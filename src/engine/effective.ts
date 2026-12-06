import type { Edge, ModelNode, PerClass } from "./types";

const CLASSES = ["reads", "writes"] as const;

/** An edge that can actually move class k: it carries k and has ratio > 0 (D13 reachability, D14 read route). */
export const routesClass = (edge: Edge, k: "reads" | "writes") => (edge.carries === "both" || edge.carries === k) && edge.ratio > 0;

/**
 * D1 + D5: effective ratio per edge, per class. Configured ratios are never changed.
 *
 *   carries excludes class k             ⇒ 0
 *   source is an LB                      ⇒ w_e / Σ w over the LB's edges carrying k   (0 if that sum is 0)
 *   source is a cache, reads             ⇒ configured × (1 − hitRate)                (only misses go on)
 *   otherwise (independent fan-out)      ⇒ configured ratio
 *
 * LB health checks (M8) will add to this function.
 */
export function effectiveRatios(nodes: ModelNode[], edges: Edge[]): Record<string, PerClass<number>> {
  const typeOf = new Map(nodes.map((n) => [n.id, n.type]));
  const missRate = new Map(nodes.flatMap((n) => (n.type === "cache" ? [[n.id, 1 - n.params.hitRate] as const] : [])));
  const carried = (edge: Edge, k: (typeof CLASSES)[number]) => (edge.carries === "both" || edge.carries === k ? edge.ratio : 0);

  // Per-LB, per-class total weight.
  const lbTotal = new Map<string, PerClass<number>>();
  for (const edge of edges) {
    if (typeOf.get(edge.source) !== "lb") continue;
    const total = lbTotal.get(edge.source) ?? { reads: 0, writes: 0 };
    for (const k of CLASSES) total[k] += carried(edge, k);
    lbTotal.set(edge.source, total);
  }

  const result: Record<string, PerClass<number>> = {};
  for (const edge of edges) {
    const total = lbTotal.get(edge.source);
    const ratio = { reads: 0, writes: 0 };
    for (const k of CLASSES) {
      const w = carried(edge, k);
      if (total !== undefined) ratio[k] = total[k] > 0 ? w / total[k] : 0;
      else if (k === "reads" && missRate.has(edge.source)) ratio[k] = w * missRate.get(edge.source)!;
      else ratio[k] = w;
    }
    result[edge.id] = ratio;
  }
  return result;
}
