import { byId } from "./order";
import type { Cycle, Edge } from "./types";

/**
 * D6: extract one actual cycle from the nodes Kahn left unprocessed, so the canvas highlights
 * the loop itself, not the nodes merely stuck downstream of it.
 *
 * Depth-first search with three states: unvisited, "visiting" (on the current path), "done".
 * Reaching a "visiting" node means we walked back onto our own path: that stretch is a cycle.
 * Deterministic: starts and edges are tried in ascending id order.
 */
export function findCycle(unprocessed: string[], edges: Edge[]): Cycle | null {
  const inScope = new Set(unprocessed);
  const outgoing = new Map<string, Edge[]>(unprocessed.map((id) => [id, []]));
  for (const edge of edges) {
    if (inScope.has(edge.source) && inScope.has(edge.target)) outgoing.get(edge.source)!.push(edge);
  }
  for (const list of outgoing.values()) list.sort((a, b) => byId(a.id, b.id));

  const state = new Map<string, "visiting" | "done">();
  const pathNodes: string[] = [];
  const pathEdges: string[] = []; // pathEdges[i] goes from pathNodes[i] to pathNodes[i + 1]

  function visit(id: string): Cycle | null {
    state.set(id, "visiting");
    pathNodes.push(id);
    for (const edge of outgoing.get(id)!) {
      const seen = state.get(edge.target);
      if (seen === "visiting") {
        const start = pathNodes.indexOf(edge.target);
        return { nodeIds: pathNodes.slice(start), edgeIds: [...pathEdges.slice(start), edge.id] };
      }
      if (seen === undefined) {
        pathEdges.push(edge.id);
        const found = visit(edge.target);
        if (found) return found;
        pathEdges.pop();
      }
    }
    state.set(id, "done");
    pathNodes.pop();
    return null;
  }

  for (const start of [...unprocessed].sort(byId)) {
    if (state.has(start)) continue;
    const found = visit(start);
    if (found) return found;
  }
  return null;
}
