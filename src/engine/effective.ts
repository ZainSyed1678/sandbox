import { BEHAVIOUR, is } from "./registry";
import type { Edge, ModelNode, PerClass, Roles } from "./types";

const CLASSES = ["reads", "writes"] as const;

/** An edge that can actually move class k: it carries k and has ratio > 0 (D13 reachability, D14 read route). */
export const routesClass = (edge: Edge, k: "reads" | "writes") => (edge.carries === "both" || edge.carries === k) && edge.ratio > 0;

/** Derives the special routing roles from the model's node types. */
export function rolesOf(nodes: ModelNode[]): Roles {
  const roles: Roles = { lbIds: new Set(), queueIds: new Set(), asyncIds: new Set(), fixedIds: new Set(), limiterIds: new Set(), dnsIds: new Set(), hitRates: new Map(), fallbackIds: new Set() };
  for (const n of nodes) {
    const behaviour = BEHAVIOUR[n.type];
    if (behaviour === "queue" || behaviour === "topic") roles.asyncIds.add(n.id);
    if (behaviour === "external" || behaviour === "limiter") roles.fixedIds.add(n.id);
    if (behaviour === "limiter") roles.limiterIds.add(n.id);
    if (behaviour === "loadBalancer" || behaviour === "resolver") roles.lbIds.add(n.id); // D17b: DNS splits like an LB
    if (behaviour === "resolver") roles.dnsIds.add(n.id);
    else if (behaviour === "queue") roles.queueIds.add(n.id);
    else if (is(n, "cache")) {
      roles.hitRates.set(n.id, n.params.hitRate);
      if (n.params.fallback) roles.fallbackIds.add(n.id);
    }
  }
  return roles;
}

/**
 * D31c: caches with `fallback` on that are down pass their requests on with hit rate 0.
 * Returns those ids and the roles with their hit rates set to 0 (unchanged roles when there are none).
 */
export function fallingBack(roles: Roles, down: Set<string>): { passThrough: Set<string>; roles: Roles } {
  const passThrough = new Set([...roles.fallbackIds].filter((id) => down.has(id)));
  if (passThrough.size === 0) return { passThrough, roles };
  const hitRates = new Map(roles.hitRates);
  for (const id of passThrough) hitRates.set(id, 0);
  return { passThrough, roles: { ...roles, hitRates } };
}

/**
 * D1 + D5: effective ratio per edge, per class. Configured ratios are never changed.
 *
 *   carries excludes class k               ⇒ 0
 *   source is an LB, DNS or queue (split)  ⇒ w_e / Σ w over its edges carrying k      (0 if that sum is 0; D1, D15, D17)
 *   source is a cache, reads               ⇒ configured × (1 − hitRate)              (only misses go on)
 *   otherwise (independent fan-out)        ⇒ configured ratio        (a topic too: each subscriber gets its own copy, D40e)
 *
 * Health checks (D9b, D18b, D18c): `down` = nodes with capacity 0.
 *   LB:    the sum skips down targets; their edges get 0. No live weight ⇒ every edge 0 (fails at the LB).
 *   queue: same (consumers pull), but no live weight ⇒ the configured split stays (dead consumers back up).
 *   DNS:   no health checks.
 *   topic: none either: a dead subscriber keeps its share, which becomes its backlog (D40e).
 */
export function effectiveRatios(
  nodes: ModelNode[],
  edges: Edge[],
  down: Set<string> = new Set(),
  roles: Roles = rolesOf(nodes), // D10c re-runs pass the roles in: a kill never changes them
): Record<string, PerClass<number>> {
  const { lbIds, queueIds, dnsIds, hitRates } = roles;
  const checked = (id: string) => lbIds.has(id) && !dnsIds.has(id); // LBs health-check; DNS doesn't (D17)
  const splits = (id: string) => lbIds.has(id) || queueIds.has(id);
  const carried = (edge: Edge, k: (typeof CLASSES)[number]) => (edge.carries === "both" || edge.carries === k ? edge.ratio : 0);

  // Per-splitter, per-class weight: over all edges, and over edges to live targets.
  const all = new Map<string, PerClass<number>>();
  const live = new Map<string, PerClass<number>>();
  for (const edge of edges) {
    if (!splits(edge.source)) continue;
    const a = all.get(edge.source) ?? { reads: 0, writes: 0 };
    const l = live.get(edge.source) ?? { reads: 0, writes: 0 };
    for (const k of CLASSES) {
      a[k] += carried(edge, k);
      if (!down.has(edge.target)) l[k] += carried(edge, k);
    }
    all.set(edge.source, a);
    live.set(edge.source, l);
  }
  // Does this splitter skip down targets for class k?
  const skipsDown = (id: string, k: (typeof CLASSES)[number]) =>
    checked(id) || (queueIds.has(id) && live.get(id)![k] > 0);

  const result: Record<string, PerClass<number>> = {};
  for (const edge of edges) {
    const ratio = { reads: 0, writes: 0 };
    for (const k of CLASSES) {
      const w = carried(edge, k);
      if (splits(edge.source)) {
        const skip = skipsDown(edge.source, k);
        const total = (skip ? live : all).get(edge.source)![k];
        ratio[k] = skip && down.has(edge.target) ? 0 : total > 0 ? w / total : 0;
      } else if (k === "reads" && hitRates.has(edge.source)) ratio[k] = w * (1 - hitRates.get(edge.source)!);
      else ratio[k] = w;
    }
    result[edge.id] = ratio;
  }
  return result;
}
