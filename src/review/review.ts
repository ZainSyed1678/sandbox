// D26: rule-based review. Structural checks on the model: design smells the numbers can't show.
// One rule (EXTERNAL_OVER_LIMIT, D40d) needs the results, and is left out without them.
import { BEHAVIOUR, is } from "../engine/registry";
import type { Edge, Model, ModelNode, Result } from "../engine/types";

export type Rule = "CLIENT_TO_DATABASE" | "DNS_WITHOUT_LB" | "READ_HEAVY_NO_CACHE" | "WORKER_WITHOUT_QUEUE" | "EXTERNAL_OVER_LIMIT";
export interface Finding {
  rule: Rule;
  severity: "warning" | "suggestion";
  /** Ascending. */
  nodeIds: string[];
  title: string;
  why: string;
}

/** D26a order: warnings first, then this order, then the first node id. */
const RULES: Rule[] = ["CLIENT_TO_DATABASE", "DNS_WITHOUT_LB", "READ_HEAVY_NO_CACHE", "WORKER_WITHOUT_QUEUE", "EXTERNAL_OVER_LIMIT"];
const READ_HEAVY = 0.8;

const isDatabase = (n: ModelNode) => n.type === "sql" || n.type === "nosql";
/** D40c: as exposed as a database when a client reaches it, but a cache helps searches little: people type different things. */
const isSearchable = (n: ModelNode) => isDatabase(n) || n.type === "search";
const list = (ids: string[]) => (ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);
const sorted = (ids: Iterable<string>) => [...new Set(ids)].sort();

/** The `wanted` nodes (databases) reachable from `start`, following only `follow` edges and passing only through nodes `through` allows. */
function databasesFrom(start: string, byId: Map<string, ModelNode>, out: Map<string, Edge[]>, follow: (e: Edge) => boolean, through: (n: ModelNode) => boolean, wanted: (n: ModelNode) => boolean = isDatabase): string[] {
  const found = new Set<string>();
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length) {
    for (const e of out.get(stack.pop()!) ?? []) {
      const next = byId.get(e.target);
      if (!next || seen.has(next.id) || e.ratio <= 0 || !follow(e)) continue;
      seen.add(next.id);
      if (wanted(next)) found.add(next.id);
      else if (through(next)) stack.push(next.id);
    }
  }
  return sorted(found);
}

/** What hands a worker its jobs in the background. */
const isAsync = (n: ModelNode | undefined) => n !== undefined && (is(n, "queue") || is(n, "topic"));

export function review(model: Model, result?: Result): Finding[] {
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Edge[]>();
  for (const e of model.edges) out.set(e.source, [...(out.get(e.source) ?? []), e]);
  const findings: Finding[] = [];

  for (const n of model.nodes) {
    if (n.type === "client") {
      const direct = databasesFrom(n.id, byId, out, () => true, (m) => is(m, "resolver") || is(m, "loadBalancer") || is(m, "limiter"), isSearchable);
      if (direct.length)
        findings.push({
          rule: "CLIENT_TO_DATABASE",
          severity: "warning",
          nodeIds: sorted([n.id, ...direct]),
          title: `A client talks to the ${direct.some((id) => isDatabase(byId.get(id)!)) ? "database" : "search index"} directly`,
          why: `${n.id} reaches ${list(direct)} with no application server in between. Anyone with the client could read or change any data; put an API in front.`,
        });
      if (n.params.readRatio >= READ_HEAVY) {
        const uncached = databasesFrom(n.id, byId, out, (e) => e.carries !== "writes", (m) => !is(m, "cache"));
        if (uncached.length)
          findings.push({
            rule: "READ_HEAVY_NO_CACHE",
            severity: "suggestion",
            nodeIds: sorted([n.id, ...uncached]),
            title: "Reads reach the database with no cache",
            why: `${n.id} sends ${Math.round(n.params.readRatio * 100)}% reads, and they reach ${list(uncached)} with no cache on the way. A cache in front would answer most of them and take that load off the database.`,
          });
      }
    }
    if (is(n, "resolver")) {
      const targets = (out.get(n.id) ?? []).filter((e) => e.ratio > 0).map((e) => byId.get(e.target)).filter((t): t is ModelNode => t !== undefined);
      const servers = sorted(targets.filter((t) => BEHAVIOUR[t.type] === "compute").map((t) => t.id));
      if (targets.length >= 2 && servers.length)
        findings.push({
          rule: "DNS_WITHOUT_LB",
          severity: "warning",
          nodeIds: sorted([n.id, ...servers]),
          title: "DNS spreads traffic with no load balancer",
          why: `${n.id} splits requests across ${list(sorted(targets.map((t) => t.id)))} but never checks they are alive: if one fails, its share keeps failing. A load balancer would send that share to the servers still up.`,
        });
    }
    if (n.type === "worker") {
      const callers = sorted(model.edges.filter((e) => e.target === n.id && e.ratio > 0 && !isAsync(byId.get(e.source))).map((e) => e.source));
      if (callers.length)
        findings.push({
          rule: "WORKER_WITHOUT_QUEUE",
          severity: "suggestion",
          nodeIds: sorted([n.id, ...callers]),
          title: "A worker is called directly",
          why: `${list(callers)} ${callers.length > 1 ? "wait" : "waits"} for ${n.id} to finish. Put a queue between them: the caller answers at once and ${n.id} catches up in the background.`,
        });
    }
    const flow = result && result.status !== "invalid" ? result.nodes[n.id] : undefined;
    if (is(n, "external") && flow && flow.status !== "down" && flow.dropFraction > 0) {
      const { reads, writes } = flow.offered;
      const callers = model.edges.filter((e) => e.target === n.id && e.ratio > 0).map((e) => byId.get(e.source)!);
      // Workers fed only in the background already set the pace; another queue would change nothing.
      const paced = callers.length > 0 && callers.every((c) => c.type === "worker" && model.edges.filter((e) => e.target === c.id && e.ratio > 0).every((e) => isAsync(byId.get(e.source))));
      findings.push({
        rule: "EXTERNAL_OVER_LIMIT",
        severity: "warning",
        nodeIds: [n.id],
        title: `${n.id} refuses calls over its limit`,
        why: paced
          ? `${list(sorted(callers.map((c) => c.id)))} ${callers.length > 1 ? "work" : "works"} faster than ${n.id} allows. With fewer or smaller workers the jobs wait in the queue instead of being refused.`
          : reads > writes
            ? `Most calls to ${n.id} are reads. A cache in front would answer the repeated ones without calling it.`
            : `Most calls to ${n.id} are writes. Put a queue and a worker in between: users get their answer at once, and the worker sets the pace. A worker that does 100 jobs a second never sends more than 100.`,
      });
    }
  }

  const rank = (f: Finding) => (f.severity === "warning" ? 0 : 1) * 10 + RULES.indexOf(f.rule);
  return findings.sort((a, b) => rank(a) - rank(b) || (a.nodeIds[0]! < b.nodeIds[0]! ? -1 : a.nodeIds[0]! > b.nodeIds[0]! ? 1 : 0));
}
