// D38(s): what a highly available draft would lose to one failure. Stricter than D10c, which only counts losing everything.
import { lost } from "../components/describe";
import { analyze } from "../engine/analyze";
import { byId } from "../engine/order";
import type { Model, ModelNode } from "../engine/types";
import { modelAt } from "../scenarios/scenarios";
import type { NodeType } from "../store/design";
import type { Wanted } from "./checks";
import { and } from "./wiring";

/** Parts an API server calls, so a load balancer that feeds one can hand it over. */
export const CALLED: NodeType[] = ["cache", "sql", "nosql", "search", "objectStorage", "queue", "topic", "external"];

/** A load balancer moves traffic to any target that is up (D9b), whether or not it can do the same job. */
export function mixedTargets(model: Model): string[] {
  return [...model.nodes].sort((a, b) => byId(a.id, b.id)).flatMap((lb) => {
    if (lb.type !== "lb") return [];
    const ids = new Set(model.edges.filter((e) => e.source === lb.id).map((e) => e.target));
    const targets = model.nodes.filter((n) => ids.has(n.id)).sort((a, b) => byId(a.id, b.id));
    if (new Set(targets.map((t) => t.type)).size <= 1) return [];
    const api = targets.find((t) => t.type === "api");
    const others = targets.filter((t) => t.type !== "api");
    const names = and(others.map((t) => t.id));
    const fix = api && others.every((t) => CALLED.includes(t.type)) ? `: remove ${lb.id}'s connection${others.length === 1 ? "" : "s"} to ${names} and let ${api.id} call ${others.length === 1 ? "it" : "them"}` : "";
    return [`${lb.id} sends to ${and(targets.map((t) => t.id))}, which can't stand in for each other. A load balancer needs copies of one type${fix}.`];
  });
}

/** Each part D10c would test whose loss loses requests. At 1 user nothing is overloaded, so every loss is the failure's. */
function losing(model: Model): { node: ModelNode; loss: number }[] {
  const low = modelAt(model, 1);
  const before = succeeds(low);
  return [...low.nodes].sort((a, b) => byId(a.id, b.id)).flatMap((node) => {
    const down = failed(node);
    if (!down) return [];
    const loss = before - succeeds({ ...low, nodes: low.nodes.map((x) => (x.id === node.id ? down : x)) });
    return loss > 1e-9 ? [{ node, loss }] : [];
  });
}

/** For check 4, without the parts D10c already named. */
export function lossesToOneFailure(model: Model, named: string[]): string[] {
  return losing(model)
    .filter(({ node }) => !named.includes(node.id))
    .map(({ node, loss }) => `If ${node.type === "sql" ? `${node.id}'s primary` : node.id} fails, ${lost(loss)} of requests are lost.`);
}

/** D38(u): high availability asked: those parts get a second copy, a sql database a replica and failover. DNS, providers and limiters can't. */
export function copies(model: Model, wanted: Wanted): { model: Model; steps: string[] } {
  const steps: string[] = [];
  if (!wanted.highAvailability) return { model, steps };
  for (let now = model; ; ) {
    const changed = new Map<string, ModelNode>();
    for (const { node: n } of losing(now)) {
      if (n.type === "sql") {
        const { readReplicas, failover } = n.params;
        if (readReplicas > 0 && failover) continue;
        if (readReplicas === 0) steps.push(`${n.id}: 0 replicas → 1`);
        if (!failover) steps.push(`${n.id}: failover on`);
        changed.set(n.id, { ...n, params: { ...n.params, readReplicas: Math.max(1, readReplicas), failover: true } });
      } else if ("instances" in n.params) {
        steps.push(`${n.id}: 1 instance → 2`);
        changed.set(n.id, { ...n, params: { ...n.params, instances: 2 } } as ModelNode);
      }
    }
    if (!changed.size) return { model: now, steps };
    now = { ...now, nodes: now.nodes.map((n) => changed.get(n.id) ?? n) };
  }
}

/** Drafts have one client (D38a). */
function succeeds(model: Model): number {
  const r = analyze(model);
  return r.status === "ok" ? (r.clients.client1?.successCombined ?? 0) : 0;
}

function failed(n: ModelNode): ModelNode | null {
  if (n.type === "client") return null;
  if (n.type === "sql") return { ...n, primaryKilled: true };
  return "instances" in n.params && n.params.instances > 1 ? null : { ...n, killed: true };
}
