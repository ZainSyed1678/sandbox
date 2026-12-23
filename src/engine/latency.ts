import { routesClass } from "./effective";
import { outgoingEdges } from "./order";
import type { Acceptance, Edge, ForwardResult, LatencySettings, NodeLatency, PerClass, Queueing, Roles } from "./types";

const RHO_CAP = 0.99; // D4 display cap: W ≤ 100 × S
const CLASSES = ["reads", "writes"] as const;

/**
 * D4: per-node M/M/1 latency, then a backward pass (reverse topological order) per class:
 *
 *   W   = S / (1 − min(ρ, 0.99))                      ρ = actual utilization
 *   L'c = (1 − d_c^k) × L_c + d_c^k × fastFailMs      a dropped call fails fast (d^k = classDrop, D16)
 *   L_n = W_n + Σ over outgoing edges: effRatio × (hopMs + L'_child)
 *   LB only: the unrouted share (1 − Σ effRatio) fails fast: + (1 − Σ effRatio) × fastFailMs   (D13)
 *   Cache reads: (1 − hit) is already in effRatio. No read route ⇒ misses fail fast: + (1 − hit) × fastFailMs (D14)
 *   SQL (D16): W per pool. L_reads starts from the read pool's W (replicas if R > 0), L_writes from the primary's.
 *   DNS (D7, D17): W = 0 and the hop into it costs 0.
 *   Cache falling back (D31c): W = fastFailMs; hit rate 0 is already in `roles` and effRatio.
 *   External service, limiter (D40d, D40f): W = S however busy; calls over the limit fail fast like any dropped call.
 *   Queue, topic: L = W (publish ack only). Consume edges are async: no latency, no unreliable flag upstream (D4, D15)
 *
 * Educational approximation: Poisson arrivals, exponential service, load spread evenly.
 * Fan-out calls are sequential. ponytail: fastFailMs is global; per-node override comes with params (M2).
 */
export function latencyPass(
  order: string[],
  forward: ForwardResult,
  baseMs: Record<string, number>,
  edges: Edge[],
  settings: LatencySettings,
  { lbIds, asyncIds, fixedIds, dnsIds, hitRates, fallbackIds }: Roles,
): Record<string, NodeLatency> {
  const result: Record<string, NodeLatency> = {};
  const outgoing = outgoingEdges(edges);

  for (const id of [...order].reverse()) {
    const node = forward.nodes[id]!;
    // D31c: a call to a dead cache that falls back fails fast, then goes on to the origin.
    const own = queueing(node, fallbackIds.has(id) && node.status === "down" ? settings.fastFailMs : baseMs[id]!, fixedIds.has(id));
    // D16: a SQL node's classes wait in different pools. Ordinary nodes: one pool for both.
    let pools: NodeLatency["pools"];
    let byClass: PerClass<Queueing> = { reads: own, writes: own };
    if (node.pools) {
      const primary = queueing(node.pools.primary, baseMs[id]!);
      const replicas = node.pools.replicas && queueing(node.pools.replicas, baseMs[id]!);
      pools = { primary, replicas };
      byClass = { reads: replicas ?? primary, writes: primary };
    }

    const endToEndMs: PerClass<number> = { reads: byClass.reads.meanMs, writes: byClass.writes.meanMs };
    const unreliable: PerClass<boolean> = { reads: byClass.reads.saturated, writes: byClass.writes.saturated };
    const routed: PerClass<number> = { reads: 0, writes: 0 };

    const out = outgoing.get(id) ?? [];
    for (const edge of asyncIds.has(id) ? [] : out) { // queue, topic: async
      const child = result[edge.target]!; // reverse order ⇒ already computed
      const d = forward.nodes[edge.target]!.classDrop;
      const ratio = forward.edges[edge.id]!.effectiveRatio;
      const hopMs = dnsIds.has(edge.target) ? 0 : settings.hopMs; // D17c: the hop into DNS is free
      for (const k of CLASSES) {
        const callMs = (1 - d[k]) * child.endToEndMs[k] + d[k] * settings.fastFailMs;
        endToEndMs[k] += ratio[k] * (hopMs + callMs);
        routed[k] += ratio[k];
        if (forward.edges[edge.id]!.traffic[k] > 0 && child.unreliable[k]) unreliable[k] = true;
      }
    }
    if (lbIds.has(id)) for (const k of CLASSES) endToEndMs[k] += (1 - routed[k]) * settings.fastFailMs;
    const hit = hitRates.get(id);
    const hasReadRoute = out.some((e) => routesClass(e, "reads"));
    if (hit !== undefined && !hasReadRoute) endToEndMs.reads += (1 - hit) * settings.fastFailMs;

    result[id] = { ...own, ...(pools && { pools }), endToEndMs, unreliable };
  }
  return result;
}

/** D4: M/M/1 time in one node or pool. Uses actual utilization; saturation uses offered load. */
function queueing(load: Acceptance, baseMs: number, fixed = false): Queueing {
  if (fixed) { // D40d, D40f: a quota, not a server filling up
    const down = load.status === "down";
    return { meanMs: baseMs, p50Ms: down ? null : baseMs, p95Ms: down ? null : baseMs, percentileStatus: down ? "down" : "stable", saturated: false };
  }
  const meanMs = baseMs / (1 - Math.min(load.utilization, RHO_CAP));
  const saturated = load.offeredLoad !== null && load.offeredLoad >= RHO_CAP;
  const percentileStatus = load.status === "down" ? "down" : saturated ? "saturated" : "stable";
  const stable = percentileStatus === "stable";
  return {
    meanMs,
    p50Ms: stable ? meanMs * Math.LN2 : null,
    p95Ms: stable ? meanMs * Math.log(20) : null,
    percentileStatus,
    saturated,
  };
}
