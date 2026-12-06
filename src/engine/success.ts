import type { Edge, ForwardResult, Success } from "./types";

const CLASSES = ["reads", "writes"] as const;

/**
 * D2: backward pass in reverse topological order, separately for reads and writes.
 *
 *   s_n^k = (1 − d_n) × route_n^k
 *   fan-out:        route = Π over outgoing edges: (s_child^k) ^ effRatio      (empty product = 1: leaf)
 *   load balancer:  route = Σ over outgoing edges: effRatio × s_child^k       (empty sum = 0: D13 no targets)
 *
 * Effective ratios come from the forward pass, so carries filters (ratio 0 ⇒ s^0 = 1) and
 * LB shares are already applied. Assumptions (D2): independent failures; s^r for fractional r
 * is an approximation. Cache and async (queue) routing arrive in M4–M5.
 */
export function successPass(
  order: string[],
  forward: ForwardResult,
  edges: Edge[],
  lbIds: Set<string>,
): Record<string, Success> {
  const success: Record<string, Success> = {};

  for (const id of [...order].reverse()) {
    const isLb = lbIds.has(id);
    const route = isLb ? { reads: 0, writes: 0 } : { reads: 1, writes: 1 };
    for (const edge of edges) {
      if (edge.source !== id) continue;
      const child = success[edge.target]!; // reverse order ⇒ children are already computed
      const ratio = forward.edges[edge.id]!.effectiveRatio;
      for (const k of CLASSES) {
        if (isLb) route[k] += ratio[k] * child[k];
        else route[k] *= child[k] ** ratio[k];
      }
    }
    const keep = 1 - forward.nodes[id]!.dropFraction;
    success[id] = { reads: keep * route.reads, writes: keep * route.writes };
  }
  return success;
}
