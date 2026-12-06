import { accept } from "./accept";
import type { Edge, Flow, ForwardResult, PerClass } from "./types";

const CLASSES = ["reads", "writes"] as const;

/**
 * D1 + D2: walk nodes in topological order. Each node accepts min(offered, capacity),
 * then every outgoing edge carries accepted × effectiveRatio, per class.
 *
 * Clients pass capacity = Infinity, so they accept all their demand (load 0, never output as ∞).
 * Nodes not in `order` (cycles) are skipped; validation stops analysis before that can happen.
 */
export function forwardPass(
  order: string[],
  capacity: Record<string, number>,
  edges: Edge[],
  ratios: Record<string, PerClass<number>>,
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
      const ratio = ratios[edge.id]!;
      const traffic = { reads: acceptance.accepted.reads * ratio.reads, writes: acceptance.accepted.writes * ratio.writes };
      const status = { reads: statusOf(edge, "reads", traffic.reads), writes: statusOf(edge, "writes", traffic.writes) };
      result.edges[edge.id] = { traffic, effectiveRatio: ratio, status };
      for (const k of CLASSES) offered[edge.target]![k] += traffic[k];
    }
  }
  return result;
}

function statusOf(edge: Edge, k: (typeof CLASSES)[number], traffic: number) {
  if (edge.carries !== "both" && edge.carries !== k) return "filtered" as const;
  return traffic > 0 ? ("active" as const) : ("idle" as const);
}
