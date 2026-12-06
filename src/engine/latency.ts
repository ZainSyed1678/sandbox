import { routesClass } from "./effective";
import type { Edge, ForwardResult, LatencySettings, NodeLatency, PerClass, Roles } from "./types";

const RHO_CAP = 0.99; // D4 display cap: W ≤ 100 × S
const CLASSES = ["reads", "writes"] as const;

/**
 * D4: per-node M/M/1 latency, then a backward pass (reverse topological order) per class:
 *
 *   W   = S / (1 − min(ρ, 0.99))                      ρ = actual utilization
 *   L'c = (1 − d_c) × L_c + d_c × fastFailMs          a dropped call fails fast
 *   L_n = W_n + Σ over outgoing edges: effRatio × (hopMs + L'_child)
 *   LB only: the unrouted share (1 − Σ effRatio) fails fast: + (1 − Σ effRatio) × fastFailMs   (D13)
 *   Cache reads: (1 − hit) is already in effRatio. No read route ⇒ misses fail fast: + (1 − hit) × fastFailMs (D14)
 *   Queue: L = W (publish ack only). Consume edges are async: no latency, no unreliable flag upstream (D4, D15)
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
  { lbIds, queueIds, hitRates }: Roles,
): Record<string, NodeLatency> {
  const result: Record<string, NodeLatency> = {};

  for (const id of [...order].reverse()) {
    const node = forward.nodes[id]!;
    const meanMs = baseMs[id]! / (1 - Math.min(node.utilization, RHO_CAP));
    const saturated = node.offeredLoad !== null && node.offeredLoad >= RHO_CAP;
    const percentileStatus = node.status === "down" ? "down" : saturated ? "saturated" : "stable";
    const stable = percentileStatus === "stable";

    const endToEndMs: PerClass<number> = { reads: meanMs, writes: meanMs };
    const unreliable: PerClass<boolean> = { reads: saturated, writes: saturated };
    const routed: PerClass<number> = { reads: 0, writes: 0 };

    for (const edge of edges) {
      if (edge.source !== id || queueIds.has(id)) continue; // async consume
      const child = result[edge.target]!; // reverse order ⇒ already computed
      const d = forward.nodes[edge.target]!.dropFraction;
      const ratio = forward.edges[edge.id]!.effectiveRatio;
      for (const k of CLASSES) {
        const callMs = (1 - d) * child.endToEndMs[k] + d * settings.fastFailMs;
        endToEndMs[k] += ratio[k] * (settings.hopMs + callMs);
        routed[k] += ratio[k];
        if (forward.edges[edge.id]!.traffic[k] > 0 && child.unreliable[k]) unreliable[k] = true;
      }
    }
    if (lbIds.has(id)) for (const k of CLASSES) endToEndMs[k] += (1 - routed[k]) * settings.fastFailMs;
    const hit = hitRates.get(id);
    const hasReadRoute = edges.some((e) => e.source === id && routesClass(e, "reads"));
    if (hit !== undefined && !hasReadRoute) endToEndMs.reads += (1 - hit) * settings.fastFailMs;

    result[id] = {
      meanMs,
      p50Ms: stable ? meanMs * Math.LN2 : null,
      p95Ms: stable ? meanMs * Math.log(20) : null,
      percentileStatus,
      saturated,
      endToEndMs,
      unreliable,
    };
  }
  return result;
}
