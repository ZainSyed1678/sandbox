import { accept } from "./accept";
import { routesClass } from "./effective";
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
  passThrough: Set<string> = new Set(), // D31c: dead caches falling back to their origin
): ForwardResult {
  const offered: Record<string, Flow> = {};
  for (const id of order) offered[id] = { ...(demand[id] ?? { reads: 0, writes: 0 }) };

  const result: ForwardResult = { nodes: {}, edges: {} };
  for (const id of order) {
    const sqlParams = sql[id];
    const out = outgoing.get(id) ?? [];
    const falling = passThrough.has(id);
    const node = sqlParams
      ? sqlAccept(offered[id]!, sqlParams) // D16: SQL has two pools
      : falling
        ? fallback(offered[id]!, out)
        : ordinary(offered[id]!, capacity[id]!);
    result.nodes[id] = node;
    const sent = falling ? node.offered : node.accepted; // D31c: a falling-back cache serves nothing and passes everything on

    for (const edge of out) {
      const ratio = ratios[edge.id]!;
      const traffic = { reads: sent.reads * ratio.reads, writes: sent.writes * ratio.writes };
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

/** D31c: down (accepts nothing), but a class with a route out goes on and doesn't fail here; one without fails as today. */
function fallback(offered: Flow, out: Edge[]): NodeFlow {
  const drop = (k: (typeof CLASSES)[number]) => (out.some((e) => routesClass(e, k)) ? 0 : 1);
  return { ...ordinary(offered, 0), classDrop: { reads: drop("reads"), writes: drop("writes") } };
}

function statusOf(edge: Edge, k: (typeof CLASSES)[number], traffic: number, targetDown: boolean) {
  if (edge.carries !== "both" && edge.carries !== k) return "filtered" as const;
  if (targetDown) return "targetDown" as const;
  return traffic > 0 ? ("active" as const) : ("idle" as const);
}
