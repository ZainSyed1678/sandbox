import type { Edge, NodeFlow, Success } from "./types";

/**
 * D2: backward pass in reverse topological order, separately for reads and writes.
 *
 *   s_n^k = (1 − d_n) × Π over outgoing edges e: (s_child^k) ^ ratio_e
 *
 * Leaves have no outgoing edges, so the product is 1 and s = 1 − d.
 * Assumptions (D2): downstream failures are independent; s^ratio for fractional
 * ratios is an approximation. ratio 0 ⇒ s^0 = 1 (no calls, no failures).
 * LB, cache and async (queue) routing arrive in M3–M5.
 */
export function successPass(order: string[], nodes: Record<string, NodeFlow>, edges: Edge[]): Record<string, Success> {
  const success: Record<string, Success> = {};

  for (const id of [...order].reverse()) {
    let reads = 1;
    let writes = 1;
    for (const edge of edges) {
      if (edge.source !== id) continue;
      const child = success[edge.target]!; // reverse order ⇒ children are already computed
      reads *= child.reads ** edge.ratio;
      writes *= child.writes ** edge.ratio;
    }
    const keep = 1 - nodes[id]!.dropFraction;
    success[id] = { reads: keep * reads, writes: keep * writes };
  }
  return success;
}
