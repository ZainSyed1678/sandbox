import { accept } from "./accept";
import { outgoingEdges } from "./order";
import { sqlAccept, type SqlParams } from "./sql";
import type { Edge, Flow, ForwardResult, NodeFlow, PerClass } from "./types";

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
  sql: Record<string, SqlParams> = {},
  outgoing: Map<string, Edge[]> = outgoingEdges(edges), // D10c re-runs pass it in: a kill never changes edges
): ForwardResult {
  const offered: Record<string, Flow> = {};
  for (const id of order) offered[id] = { ...(demand[id] ?? { reads: 0, writes: 0 }) };

  const result: ForwardResult = { nodes: {}, edges: {} };
  for (const id of order) {
    const sqlParams = sql[id];
    const node = sqlParams ? sqlAccept(offered[id]!, sqlParams) : ordinary(offered[id]!, capacity[id]!); // D16: SQL has two pools
    result.nodes[id] = node;

    for (const edge of outgoing.get(id) ?? []) {
      const ratio = ratios[edge.id]!;
      const traffic = { reads: node.accepted.reads * ratio.reads, writes: node.accepted.writes * ratio.writes };
      const removed = capacity[edge.target] === 0 && edge.ratio > 0; // down target with no share ⇒ health check took it out
      const status = {
        reads: statusOf(edge, "reads", traffic.reads, removed && ratio.reads === 0),
        writes: statusOf(edge, "writes", traffic.writes, removed && ratio.writes === 0),
      };
      result.edges[edge.id] = { traffic, effectiveRatio: ratio, status };
      for (const k of CLASSES) offered[edge.target]![k] += traffic[k];
    }
  }
  return result;
}

/** D2: one capacity; both classes dropped at the same rate. */
function ordinary(offered: Flow, capacity: number): NodeFlow {
  const acceptance = accept(offered, capacity);
  const d = acceptance.dropFraction;
  return { offered, ...acceptance, classDrop: { reads: d, writes: d } };
}

function statusOf(edge: Edge, k: (typeof CLASSES)[number], traffic: number, targetDown: boolean) {
  if (edge.carries !== "both" && edge.carries !== k) return "filtered" as const;
  if (targetDown) return "targetDown" as const;
  return traffic > 0 ? ("active" as const) : ("idle" as const);
}
