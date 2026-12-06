import type { Edge, TopoResult } from "./types";

/**
 * D6 + D10: Kahn's algorithm. Among ready nodes, always take the smallest id,
 * so the order never depends on how nodes/edges were inserted.
 *
 * Nodes left over are in a cycle or downstream of one (DFS extraction comes in M2).
 * Assumes every edge endpoint is in nodeIds (M2 validation guarantees it).
 */
export function topoOrder(nodeIds: string[], edges: Edge[]): TopoResult {
  const inDegree = new Map(nodeIds.map((id) => [id, 0]));
  const children = new Map(nodeIds.map((id) => [id, [] as string[]]));
  for (const { source, target } of edges) {
    inDegree.set(target, inDegree.get(target)! + 1);
    children.get(source)!.push(target);
  }

  const ready = nodeIds.filter((id) => inDegree.get(id) === 0);
  const order: string[] = [];

  while (ready.length > 0) {
    // ponytail: re-sort each pop is O(n² log n); fine for ≤ 200 nodes, use a heap if it shows up in the benchmark.
    ready.sort(byId);
    const id = ready.shift()!;
    order.push(id);
    for (const child of children.get(id)!) {
      const left = inDegree.get(child)! - 1;
      inDegree.set(child, left);
      if (left === 0) ready.push(child);
    }
  }

  const done = new Set(order);
  return { order, unprocessed: nodeIds.filter((id) => !done.has(id)).sort(byId) };
}

/** Plain code-unit comparison: identical on every machine, unlike localeCompare. */
export const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Each node's outgoing edges, in their original order (so sums run in the same order as a full scan). */
export function outgoingEdges(edges: Edge[]): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>();
  for (const edge of edges) {
    const list = out.get(edge.source);
    if (list) list.push(edge);
    else out.set(edge.source, [edge]);
  }
  return out;
}

/** Breadth-first search: every node reachable from `starts` along edges that pass `follow`. */
export function reachable(starts: Iterable<string>, edges: Edge[], follow: (edge: Edge) => boolean = () => true): Set<string> {
  const reached = new Set(starts);
  const queue = [...reached];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const edge of edges) {
      if (edge.source === id && follow(edge) && !reached.has(edge.target)) {
        reached.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return reached;
}
