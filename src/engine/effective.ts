import type { Edge, ModelNode, PerClass, Roles } from "./types";

const CLASSES = ["reads", "writes"] as const;

/** An edge that can actually move class k: it carries k and has ratio > 0 (D13 reachability, D14 read route). */
export const routesClass = (edge: Edge, k: "reads" | "writes") => (edge.carries === "both" || edge.carries === k) && edge.ratio > 0;

/** Derives the special routing roles from the model's node types. */
export function rolesOf(nodes: ModelNode[]): Roles {
  const ids = (type: ModelNode["type"]) => new Set(nodes.filter((n) => n.type === type).map((n) => n.id));
  return {
    lbIds: new Set([...ids("lb"), ...ids("dns")]), // D17b: DNS splits like an LB
    queueIds: ids("queue"),
    dnsIds: ids("dns"),
    hitRates: new Map(nodes.flatMap((n) => (n.type === "cache" ? [[n.id, n.params.hitRate] as const] : []))),
  };
}

/**
 * D1 + D5: effective ratio per edge, per class. Configured ratios are never changed.
 *
 *   carries excludes class k             ⇒ 0
 *   source is an LB, DNS or queue (split) ⇒ w_e / Σ w over its edges carrying k       (0 if that sum is 0; D1, D15, D17)
 *   source is a cache, reads             ⇒ configured × (1 − hitRate)                (only misses go on)
 *   otherwise (independent fan-out)      ⇒ configured ratio
 *
 * LB health checks (M8) will add to this function.
 */
export function effectiveRatios(nodes: ModelNode[], edges: Edge[]): Record<string, PerClass<number>> {
  const { lbIds, queueIds, hitRates } = rolesOf(nodes);
  const splits = (id: string) => lbIds.has(id) || queueIds.has(id);
  const carried = (edge: Edge, k: (typeof CLASSES)[number]) => (edge.carries === "both" || edge.carries === k ? edge.ratio : 0);

  // Per-splitter, per-class total weight.
  const splitTotal = new Map<string, PerClass<number>>();
  for (const edge of edges) {
    if (!splits(edge.source)) continue;
    const total = splitTotal.get(edge.source) ?? { reads: 0, writes: 0 };
    for (const k of CLASSES) total[k] += carried(edge, k);
    splitTotal.set(edge.source, total);
  }

  const result: Record<string, PerClass<number>> = {};
  for (const edge of edges) {
    const total = splitTotal.get(edge.source);
    const ratio = { reads: 0, writes: 0 };
    for (const k of CLASSES) {
      const w = carried(edge, k);
      if (total !== undefined) ratio[k] = total[k] > 0 ? w / total[k] : 0;
      else if (k === "reads" && hitRates.has(edge.source)) ratio[k] = w * (1 - hitRates.get(edge.source)!);
      else ratio[k] = w;
    }
    result[edge.id] = ratio;
  }
  return result;
}
