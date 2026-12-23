import { routesClass } from "./effective";
import { outgoingEdges } from "./order";
import type { Edge, ForwardResult, Roles, Success } from "./types";

const CLASSES = ["reads", "writes"] as const;

/**
 * D2: backward pass in reverse topological order, separately for reads and writes.
 *
 *   s_n^k = (1 − d_n^k) × route_n^k                                            (d^k = classDrop, D16)
 *   fan-out:        route = Π over outgoing edges: (s_child^k) ^ effRatio      (empty product = 1: leaf)
 *   load balancer:  route = Σ over outgoing edges: effRatio × s_child^k       (empty sum = 0: D13 no targets)
 *   cache, reads:   route = hit + (1 − hit) × Π over read edges: s_child ^ configuredRatio
 *                   (no read edge ⇒ the product is 0, not 1: misses with no origin fail, D14)
 *   cache, writes:  fan-out rule (writes pass straight through)
 *   queue, topic:   route = 1: consume edges are async, so s_queue = 1 − d_queue (D2, D15)
 *
 * D40f: with `only`, just those nodes drop anything: every other node, a splitter with no live target and a cache
 * with nothing behind it let everything through. 1 − the result is what those nodes alone turn away.
 *
 * Effective ratios come from the forward pass, so carries filters (ratio 0 ⇒ s^0 = 1) and
 * LB shares are already applied. Assumptions (D2): independent failures; s^r for fractional r
 * is an approximation.
 */
export function successPass(
  order: string[],
  forward: ForwardResult,
  edges: Edge[],
  { lbIds, asyncIds, hitRates }: Roles,
  outgoing: Map<string, Edge[]> = outgoingEdges(edges), // D10c re-runs pass it in: a kill never changes edges
  only?: Set<string>,
): Record<string, Success> {
  const success: Record<string, Success> = {};

  for (const id of [...order].reverse()) {
    const isLb = lbIds.has(id);
    const route = isLb && !only ? { reads: 0, writes: 0 } : { reads: 1, writes: 1 };
    for (const edge of asyncIds.has(id) ? [] : (outgoing.get(id) ?? [])) { // queue, topic: async, worker failures stay with the worker
      const child = success[edge.target]!; // reverse order ⇒ children are already computed
      const ratio = forward.edges[edge.id]!.effectiveRatio;
      for (const k of CLASSES) {
        if (isLb) route[k] += ratio[k] * (only ? child[k] - 1 : child[k]);
        else route[k] *= child[k] ** ratio[k];
      }
    }
    const hit = hitRates.get(id);
    if (hit !== undefined) route.reads = hit + (1 - hit) * missRoute(outgoing.get(id) ?? [], success, only ? 1 : 0);

    const classDrop = only && !only.has(id) ? { reads: 0, writes: 0 } : forward.nodes[id]!.classDrop;
    success[id] = { reads: (1 - classDrop.reads) * route.reads, writes: (1 - classDrop.writes) * route.writes };
  }
  return success;
}

/** D2/D14: success of a cache miss: every read edge's call must succeed; no read edge ⇒ `none`. */
function missRoute(cacheEdges: Edge[], success: Record<string, Success>, none: number): number {
  const readEdges = cacheEdges.filter((e) => routesClass(e, "reads"));
  if (readEdges.length === 0) return none;
  return readEdges.reduce((product, e) => product * success[e.target]!.reads ** e.ratio, 1);
}
