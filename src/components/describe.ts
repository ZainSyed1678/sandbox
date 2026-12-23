// Results as a student reads them: formatted figures, worked lines and plain sentences.
// Pure functions over the engine's Result; the engine never rounds, so all rounding happens here.
import { assumptionsFor, changedAssumptions, figuresOf, isSized, UNITS, type AssumptionKey, type SizedNode } from "../engine/figures";
import { analyze } from "../engine/analyze";
import type { AnalysisResult, Flow, Model, ModelNode, NodeResult, Outcome } from "../engine/types";
import { CATALOG } from "./catalog";

export const TARGET = 0.7; // D10d: recommendations size for 70% load
const EPS = 1e-9;
const SIZE = { S: "small", M: "medium", L: "large" } as const;
const WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

// ---- formatting ----
export const num = (n: number) => Math.round(n).toLocaleString("en-US");
/** Floored, so 69.99% never shows as 70% and 99.9% never as 100%. */
export const pct = (x: number | null) => (x === null ? "no capacity" : `${Math.floor(x * 100 + EPS)}%`);
export const share = (x: number) => `${Math.floor(x * 100 + EPS)}%`;
/** A failing share, given the share that succeeds: the complement of `share`, so the two always add up to 100%. */
const failShare = (x: number) => `${100 - Math.floor(x * 100 + EPS)}%`;
/** A dropped or failing fraction (1/6 ⇒ "17%"), rounded so it matches the succeeding share it complements. */
export const lost = (x: number) => failShare(1 - x);
export const ms = (x: number) => (x < 10 ? `${x.toFixed(1)} ms` : `${num(x)} ms`);
export const usd = (x: number) => `$${num(x)}`;
export const delta = (x: number | null) => (x === null ? "no fix modelled" : `${x < 0 ? "−" : "+"}${usd(Math.abs(x))}/mo`);
export const total = (f: Flow) => f.reads + f.writes;

// ---- per node ----
export type Level = "idle" | "down" | "ok" | "warm" | "hot";

export function levelOf(res: NodeResult): Level {
  if (res.status === "down") return "down";
  if (res.status === "idle" || res.offeredLoad === null) return "idle";
  if (res.offeredLoad >= 1 - EPS) return "hot";
  if (res.offeredLoad >= TARGET - EPS) return "warm";
  return "ok";
}

export const shardsOf = (node: ModelNode) => (node.type === "sql" ? (node.params.shards ?? 1) : 1);

/** D40f: a limiter over its limit is doing its job, so it never shows as near or over capacity. */
export const levelFor = (node: ModelNode, res: NodeResult): Level => {
  const level = levelOf(res);
  return node.type === "limiter" && (level === "warm" || level === "hot") ? "ok" : level;
};

/** D40f: the three shares as shown; they always add up to 100%. */
export function outcomeShares(o: Outcome): { succeed: string; throttled: string; fail: string } {
  const s = o.successCombined ?? 0;
  const t = o.throttledCombined ?? 0;
  const [succeed, notFailed] = [parseInt(share(s), 10), parseInt(share(s + t), 10)];
  return { succeed: `${succeed}%`, throttled: `${notFailed - succeed}%`, fail: `${100 - notFailed}%` };
}

/** Requests/sec the node can take (a SQL node: its primaries). null: clients and DNS have no limit. */
export function capacityOf(node: ModelNode): number | null {
  if (node.type === "client" || node.type === "dns") return null;
  if (node.type === "external" || node.type === "limiter") return node.params.limit;
  if (node.type === "sql") return shardsOf(node) * figuresOf(node).capacity;
  return node.params.instances * figuresOf(node).capacity;
}

// ---- assumptions (D40b) ----
/** An input as typed: 0.04, 5,000. Not rounded like a result. */
const exact = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 6 });
const onMachine = (node: SizedNode) => assumptionsFor(node.type).workMs !== undefined;

/** Name, explanation and format of one input, for the panel and the tutor. */
export function assumptionLabel(node: SizedNode, key: AssumptionKey): { label: string; hint: string; show: (x: number) => string } {
  switch (key) {
    case "workMs":
      return { label: "Work per request", hint: "Milliseconds a core is busy", show: (x) => `${exact(x)} ms` };
    case "waitMs":
      return { label: "Waiting per request", hint: "Milliseconds; keeps no core busy", show: (x) => `${exact(x)} ms` };
    case "limitPerUnit":
      return { label: "Limit per unit", hint: "Requests a second the provider allows", show: (x) => `${exact(x)} a second` };
    case "latencyMs":
      return { label: "Time per request", hint: "Milliseconds", show: (x) => `${exact(x)} ms` };
    case "pricePerUnit":
      return { label: `Price per ${onMachine(node) ? "core" : "unit"}`, hint: "Dollars a month", show: (x) => `$${exact(x)}` };
  }
}

/** Where one instance's capacity comes from: "2 cores × 1,000 ÷ 4 ms = 500 a second". */
export function assumptionSum(node: SizedNode): string {
  const a = assumptionsFor(node.type, node.params.assumptions);
  const units = UNITS[node.params.size];
  const { capacity } = figuresOf(node);
  const result = `${capacity < 10 ? capacity.toLocaleString("en-US", { maximumSignificantDigits: 2 }) : num(capacity)} a second`;
  if (a.workMs === undefined) return `${units} × ${exact(a.limitPerUnit!)} = ${result}`;
  return `${units} ${units === 1 ? "core" : "cores"} × 1,000 ÷ ${exact(a.workMs)} ms = ${result}`;
}

/** What the student changed, with the defaults; null when nothing is changed. */
export function changedText(node: ModelNode): string | null {
  const keys = changedAssumptions(node);
  if (!isSized(node) || keys.length === 0) return null;
  const now = assumptionsFor(node.type, node.params.assumptions);
  const usual = assumptionsFor(node.type);
  return keys
    .map((k) => {
      const { label, show } = assumptionLabel(node, k);
      return `${label[0]!.toLowerCase()}${label.slice(1)} ${show(now[k]!)} (default ${show(usual[k]!)})`;
    })
    .join(", ");
}

function usersOf(model: Model, clientId: string): number {
  const shares = model.nodes.reduce((s, n) => s + (n.type === "client" ? n.params.userShare : 0), 0);
  const c = model.nodes.find((n) => n.id === clientId);
  return c?.type === "client" && shares > 0 ? (model.settings.totalUsers * c.params.userShare) / shares : 0;
}

const nodeOf = (model: Model, id: string) => model.nodes.find((n) => n.id === id)!;

/** D31b: the primary is down and a replica took its place. */
const promoted = (node: ModelNode) => node.type === "sql" && !node.killed && node.primaryKilled === true && node.params.failover === true && node.params.readReplicas >= 1;

/** D31c: a dead cache with fallback on, passing requests on to its origin (a class with nowhere to go still fails). */
const fallsBack = (node: ModelNode, res: NodeResult) =>
  (node.type === "cache" || node.type === "cdn") && node.params.fallback === true && res.status === "down" && (res.classDrop.reads === 0 || res.classDrop.writes === 0);

/** Down with nothing still serving. A killed primary makes a SQL node "down" while its replicas still serve reads (D18a). */
function fullyDown(node: ModelNode, res: NodeResult): boolean {
  const replicasServe = node.type === "sql" && !node.killed && res.pools?.replicas;
  return res.status === "down" && !replicasServe && !fallsBack(node, res);
}

/**
 * The Dropped row: the share of arriving requests that fail here, from the per-class drops (D16), so a dead cache
 * that falls back (D31c) shows 0%. Equals dropFraction for every other node. A down node has d = 1 by definition (D4),
 * which only means something if requests arrive.
 */
export function droppedText(res: NodeResult): string {
  const arriving = total(res.offered);
  if (arriving === 0) return "none arriving";
  return lost((res.offered.reads * res.classDrop.reads + res.offered.writes * res.classDrop.writes) / arriving);
}

/** The time rows for a fully down node: every request costs fastFailMs (D4: d = 1 ⇒ L' = fastFailMs). null when it runs. */
export function downTime(model: Model, r: AnalysisResult, id: string): string | null {
  return fullyDown(nodeOf(model, id), r.nodes[id]!) ? `fails fast: ${ms(model.settings.fastFailMs)}` : null;
}

/** The load sum for one node, as a student would write it. */
export function workedLines(model: Model, r: AnalysisResult, id: string): string[] {
  const node = nodeOf(model, id);
  const res = r.nodes[id]!;
  if (node.type === "client") {
    const lines = [`${num(usersOf(model, id))} users → ${num(total(r.clients[id]?.demand ?? { reads: 0, writes: 0 }))} req/s`];
    const attempts = r.clients[id]?.attempts;
    const retries = node.params.retries ?? 0;
    // D30b: the tries the retries add are the load the design really carries.
    if (attempts) lines.push(`${retries} ${retries === 1 ? "retry" : "retries"} → ${num(total(attempts))} tries/s`);
    return lines;
  }
  if (fullyDown(node, res)) return ["down: requests fail fast"];
  if (fallsBack(node, res)) return [`down: ${num(total(res.offered))} req/s go straight to the origin`];
  if (res.status === "idle") return ["no traffic"];
  // D31b: after a promotion one replica fewer serves reads.
  const lead = promoted(node) ? ["primary down: a replica took over"] : [];
  if (node.type === "sql" && res.pools?.replicas) {
    const { primary, replicas } = res.pools;
    const cap = figuresOf(node).capacity;
    const n = shardsOf(node);
    const per = n > 1 ? `${n} shards × ` : "";
    return [
      ...lead,
      primary.status === "down" ? "primary: down, writes fail" : `primary ${num(total(primary.offered))} ÷ ${per ? `(${per}${num(cap)})` : num(cap)} = ${pct(primary.offeredLoad)}`,
      `replicas ${num(total(replicas.offered))} ÷ (${per}${node.params.readReplicas - lead.length} × ${num(cap)}) = ${pct(replicas.offeredLoad)}`,
    ];
  }
  const cap = capacityOf(node);
  const offered = total(res.offered);
  if (cap === null) return [`${num(offered)} req/s, no capacity limit modelled`];
  const room = shardsOf(node) > 1 ? `(${shardsOf(node)} shards × ${num(cap / shardsOf(node))})` : num(cap);
  const lines = [...lead, `${num(offered)} ÷ ${room} = ${pct(res.offeredLoad)}`];
  if (res.dropFraction > 0) lines.push(`→ ${num(offered * res.dropFraction)} ${node.type === "external" ? "calls/s refused" : node.type === "limiter" ? "req/s turned away" : "req/s dropped"}`);
  return lines;
}

/** "API servers", "load balancers": the catalog label in plural, lower case unless it starts with an acronym. */
function plural(node: ModelNode): string {
  const label = CATALOG[node.type].label;
  return `${/^[A-Z]{2}/.test(label) ? label : label[0]!.toLowerCase() + label.slice(1)}s`;
}

// ---- the whole design ----
/** One sentence on how the design copes, one for each limiter at work, and the sums behind them. */
export function verdict(model: Model, r: AnalysisResult): { sentence: string; working: string[] } {
  const said = coping(model, r);
  const limits = model.nodes
    .filter((n) => n.type === "limiter" && r.nodes[n.id]!.status !== "down" && r.nodes[n.id]!.dropFraction > 0)
    .map((n) => ` ${n.id} turns away ${num(total(r.nodes[n.id]!.offered) - total(r.nodes[n.id]!.accepted))} req/s.`)
    .sort();
  return { ...said, sentence: said.sentence + limits.join("") };
}

function coping(model: Model, r: AnalysisResult): { sentence: string; working: string[] } {
  const demand = Object.values(r.clients).reduce((s, c) => s + total(c.demand), 0);
  const s = r.overall.successCombined;
  if (r.overall.status === "noDemand" || demand === 0 || s === null) return { sentence: "No requests reach the design yet.", working: [] };
  const fail = outcomeShares(r.overall).fail;
  const sent = `${num(demand)} req/s sent → ${share(s)} succeed`;
  const allSucceed = s >= 1 - EPS;
  const lead = allSucceed ? "Every request succeeds" : `${share(s)} of requests succeed`;
  const top = r.bottlenecks.current;
  if (!top) return { sentence: `${lead}.`, working: [sent] };

  const at = top.offeredLoad;
  const zone = at > TARGET + EPS ? `at ${pct(at)}, above the 70% target` : `right at the 70% target`;

  if (top.pool) {
    const name = `${top.nodeId}'s ${top.pool === "replicas" ? "read replicas" : "primary"}`;
    const many = top.pool === "replicas";
    const working = [...workedLines(model, r, top.nodeId), sent];
    if (at >= 1 - EPS) return { sentence: `${name} ${many ? "are" : "is"} over capacity, so ${fail} of requests fail.`, working };
    if (at >= TARGET - EPS) return { sentence: `${lead}, but ${name} ${many ? "run" : "runs"} ${zone}, so any more traffic makes waits grow fast.`, working };
    return { sentence: `${lead}. The busiest part, ${name}, ${many ? "run" : "runs"} at ${pct(at)}, under the 70% target.`, working };
  }

  // Components of the same type at the same load read as one group ("the two API servers").
  const leadNode = nodeOf(model, top.nodeId);
  const ids = model.nodes
    .filter((n) => n.type === leadNode.type && r.nodes[n.id]!.offeredLoad !== null && Math.abs(r.nodes[n.id]!.offeredLoad! - at) < EPS)
    .map((n) => n.id)
    .sort();
  const many = ids.length > 1;
  const each = many ? " each" : "";
  const group = `the ${WORDS[ids.length] ?? ids.length} ${plural(leadNode)}`;

  if (at >= 1 - EPS) {
    const offered = total(r.nodes[top.nodeId]!.offered);
    const cap = capacityOf(leadNode)!;
    // Over capacity yet no user fails: only a consumer behind a queue (D15b), whose drops are backlog.
    if (allSucceed) {
      const name = many ? group : top.nodeId;
      // D40d: a refused call isn't waiting anywhere.
      if (leadNode.type === "external" && offered > cap + EPS)
        return {
          sentence: `${lead}, but ${name} ${many ? "get" : "gets"} ${num(offered)} calls/s${each} and ${many ? "allow" : "allows"} ${num(cap)}, so ${many ? "they refuse" : "it refuses"} ${num(offered - cap)} calls/s${each}.`,
          working: [`${num(offered)} ÷ ${num(cap)} = ${pct(at)}${each}`, `${num(offered)} − ${num(cap)} = ${num(offered - cap)} calls/s refused${each}`, sent],
        };
      return {
        sentence: `${lead}, but ${name} ${many ? "get" : "gets"} ${num(offered)} msg/s${each} and can handle ${num(cap)}, so ${many ? "their" : "its"} backlog grows by ${num(offered - cap)} msg/s${each}.`,
        working: [`${num(offered)} ÷ ${num(cap)} = ${pct(at)}${each}`, `${num(offered)} − ${num(cap)} = ${num(offered - cap)} msg/s added to the backlog${each}`, sent],
      };
    }
    const name = many ? group[0]!.toUpperCase() + group.slice(1) : top.nodeId;
    return {
      sentence: `${name} ${many ? "get" : "gets"} ${num(offered)} req/s${each} but can handle ${num(cap)}, so ${fail} of requests fail.`,
      working: [`${num(offered)} ÷ ${num(cap)} = ${pct(at)}${each}`, `${num(offered)} − ${num(cap)} = ${num(offered - cap)} req/s dropped${each}`, sent],
    };
  }
  const name = many ? group : top.nodeId;
  const working = [...workedLines(model, r, top.nodeId).map((l) => l + each), sent];
  if (at >= TARGET - EPS && leadNode.type === "external") return { sentence: `${lead}, but ${name} ${many ? "are" : "is"} at ${pct(at)}${each} of the calls allowed, and any over the limit are refused.`, working };
  if (at >= TARGET - EPS) return { sentence: `${lead}, but ${name} ${many ? "run" : "runs"} ${zone}${each}, so any more traffic makes waits grow fast.`, working };
  return { sentence: `${lead}. The busiest ${many ? "parts" : "part"}, ${name}, ${many ? "run" : "runs"} at ${pct(at)}${each}, under the 70% target.`, working };
}

/** The panel's headline: how the design copes, in a few words. The graphs under it show why. */
export function headline(r: AnalysisResult): string {
  const s = r.overall.successCombined;
  if (r.overall.status === "noDemand" || s === null) return "No requests reach the design yet";
  // D40f: judged on success, so turning people away never looks like coping.
  if (s < 1 - EPS) return `${failShare(s)} of requests ${(r.overall.throttledCombined ?? 0) > EPS ? "don't succeed" : "fail"}`;
  const load = r.bottlenecks.current?.offeredLoad ?? 0;
  const warned = (code: string) => r.warnings.some((w) => w.code === code);
  if (warned("EXTERNAL_OVER_LIMIT") && !warned("QUEUE_BACKLOG")) return "Every request succeeds, but an external service refuses calls"; // D40d
  if (load >= 1 - EPS) return "Every request succeeds, but a backlog is growing"; // D15b: only a consumer behind a queue
  return load >= TARGET - EPS ? "Every request succeeds, but close to the limit" : "Every request succeeds";
}

/** The design with every recommendation applied, analysed by the engine: the "after" in the Fix it graphs. null when there is nothing to apply. */
export function afterFixes(model: Model, r: AnalysisResult): AnalysisResult | null {
  let changed = false;
  const nodes = model.nodes.map((node): ModelNode => {
    const rec = r.nodes[node.id]?.recommendation;
    if (!rec) return node;
    if (rec.kind === "instances" && "instances" in node.params) {
      changed = true;
      return { ...node, params: { ...node.params, instances: rec.needed } } as ModelNode;
    }
    if (rec.kind === "sql" && node.type === "sql" && rec.size.needed !== null && rec.replicas.needed !== null) {
      changed = true;
      return { ...node, params: { ...node.params, size: rec.size.needed, readReplicas: rec.replicas.needed, ...(rec.shards && { shards: rec.shards.needed }) } };
    }
    return node;
  });
  if (!changed) return null;
  const after = analyze({ ...model, nodes });
  return after.status === "invalid" ? null : after;
}

export interface FixGroup {
  ids: string[];
  label: string;
  why: string;
  /** Total for the group; null when no design fixes it (D19d). */
  deltaUsd: number | null;
}

/** Recommendations (D10d, D21), with identical ones on same-type components sharing a row. */
export function fixGroups(model: Model, r: AnalysisResult): FixGroup[] {
  const groups: { node: ModelNode; ids: string[] }[] = [];
  for (const node of model.nodes) {
    const rec = r.nodes[node.id]?.recommendation;
    if (!rec) continue;
    const same = groups.find((g) => {
      const other = r.nodes[g.node.id]!;
      return rec.kind === "instances" && other.recommendation?.kind === "instances" && g.node.type === node.type
        && other.recommendation.needed === rec.needed && other.recommendation.monthlyCostDeltaUsd === rec.monthlyCostDeltaUsd
        && Math.abs(total(other.potential.demand) - total(r.nodes[node.id]!.potential.demand)) < EPS;
    });
    if (same) same.ids.push(node.id);
    else groups.push({ node, ids: [node.id] });
  }
  return groups.map(({ node, ids }) => {
    const res = r.nodes[node.id]!;
    const rec = res.recommendation!;
    const k = ids.length;
    const span = k > 1 ? `${ids[0]}–${ids[k - 1]}` : ids[0];
    let label: string;
    let why: string;
    if (rec.kind === "instances") {
      const perInstance = capacityOf(node)! / ("instances" in node.params ? node.params.instances : 1);
      label = `${span}: ${rec.needed} instance${rec.needed === 1 ? "" : "s"}${k > 1 ? " each" : ""}`;
      why = `round up (${num(total(res.potential.demand))} ÷ ${num(perInstance * TARGET)}) = ${rec.needed}`;
    } else {
      const { size, replicas } = rec;
      const n = rec.shards?.needed ?? shardsOf(node);
      label = `${span}: ${size.needed === null ? "more writes than 100 shards can take" : `${n > 1 ? `${n} shards × ` : ""}${SIZE[size.needed]}${replicas.needed ? ` + ${replicas.needed} replicas${n > 1 ? " each" : ""}` : ", no replicas"}`}`;
      why = rec.shards
        ? `The largest size can't take ${num(res.potential.demand.writes)} writes/s at the 70% target, and replicas copy every write. Shards split them.`
        : `Cheapest size for ${num(res.potential.demand.reads)} reads and ${num(res.potential.demand.writes)} writes/s at the 70% target.`;
    }
    if (res.offeredLoad !== null && res.potential.offeredLoad !== null && res.potential.offeredLoad > res.offeredLoad + EPS)
      why += `${why.endsWith(".") ? "" : "."} Now ${pct(res.offeredLoad)}; ${pct(res.potential.offeredLoad)} once the parts before it keep up`;
    return { ids, label, why, deltaUsd: rec.monthlyCostDeltaUsd === null ? null : rec.monthlyCostDeltaUsd * k };
  });
}

/** D10c: what each single point of failure is and what stops if it fails. */
export function spofLines(model: Model, r: AnalysisResult): { nodeId: string; label: string; why: string }[] {
  return r.spofs.map((s) => {
    const classes = (["reads", "writes"] as const).filter((k) => s.affected.some((a) => a.class === k)).join(" and ");
    const node = nodeOf(model, s.nodeId);
    const type = node.type;
    const reason = s.part === "primary"
      ? `${shardsOf(node) > 1 ? "Each shard's one primary takes all its writes" : "One primary takes every write"}, and ${node.type === "sql" && node.params.readReplicas > 0 ? "failover is off" : "no replica can take over"}.`
      : type === "dns" ? "One DNS provider."
      : type === "limiter" ? "Every request behind it passes through this one part."
      : type === "external" ? "An outside service: you can't run a second copy."
      : "Runs as one copy; run two or more so one can fail.";
    return { nodeId: s.nodeId, label: `${s.nodeId}${s.part === "primary" ? " primary" : ""}: single point of failure`, why: `${reason} If it fails, ${classes} stop.` };
  });
}

/** Average latency, or why there is no honest number. */
export function latencyText(o: Outcome): string {
  if (o.status === "noDemand" || o.successCombined === null || o.successCombined === 0 || o.latencyCombinedMs === null) return "n/a";
  return o.unreliable ? "unbounded" : ms(o.latencyCombinedMs);
}
