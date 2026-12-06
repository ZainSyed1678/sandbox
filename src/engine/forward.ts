import { accept } from "./accept";
import type { Edge, Flow, ForwardResult } from "./types";

/**
 * D1 + D2: walk nodes in topological order. Each node accepts min(offered, capacity),
 * then every outgoing edge carries accepted × ratio, per class.
 *
 * Clients pass capacity = Infinity, so they accept all their demand (load 0, never output as ∞).
 * Nodes not in `order` (cycles) are skipped; M2 stops analysis before that can happen.
 */
export function forwardPass(
  order: string[],
  capacity: Record<string, number>,
  edges: Edge[],
  demand: Record<string, Flow>,
): ForwardResult {
  const offered: Record<string, Flow> = {};
  for (const id of order) offered[id] = { ...(demand[id] ?? { reads: 0, writes: 0 }) };

  const result: ForwardResult = { nodes: {}, edges: {} };
  for (const id of order) {
    const acceptance = accept(offered[id]!, capacity[id]!);
    result.nodes[id] = { offered: offered[id]!, ...acceptance };

    // ponytail: scans all edges per node, O(nodes × edges); index by source if the M9 benchmark needs it.
    for (const edge of edges) {
      if (edge.source !== id) continue;
      const out = { reads: acceptance.accepted.reads * edge.ratio, writes: acceptance.accepted.writes * edge.ratio };
      result.edges[edge.id] = out;
      offered[edge.target]!.reads += out.reads;
      offered[edge.target]!.writes += out.writes;
    }
  }
  return result;
}
