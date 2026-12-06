import { routesClass } from "./effective";
import { byId } from "./order";
import type { Edge, Issue, Model, NodeFlow } from "./types";

/**
 * Computable-but-suspicious designs (D11 warnings). Runs on valid models; never blocks analysis.
 *
 * DOUBLE_COUNT_READS (D5): node n sends reads to cache C and also directly to X, while C sends its
 * misses to X. X then receives every read twice: once directly, once per miss. Usually the direct
 * edge was meant to carry writes only (cache-aside).
 */
export function lintWarnings({ nodes, edges }: Model): Issue[] {
  const warnings: Issue[] = [];
  const caches = new Set(nodes.filter((n) => n.type === "cache").map((n) => n.id));
  const readEdges = edges.filter((e) => routesClass(e, "reads")).sort((a, b) => byId(a.id, b.id));

  for (const toCache of readEdges) {
    if (!caches.has(toCache.target)) continue;
    const [n, cache] = [toCache.source, toCache.target];
    for (const miss of readEdges) {
      if (miss.source !== cache) continue;
      const direct = readEdges.find((e) => e.source === n && e.target === miss.target);
      if (!direct) continue;
      warnings.push({
        code: "DOUBLE_COUNT_READS",
        severity: "warning",
        message: `Reads may be double-counted: "${n}" reads "${miss.target}" both directly and through cache "${cache}". Set ${direct.id} to carries: writes.`,
        nodeIds: [n, cache, miss.target],
        edgeIds: [direct.id],
      });
    }
  }
  return warnings;
}

/**
 * QUEUE_BACKLOG (D15): a queue consumer dropping messages isn't failing users (consume is async),
 * but its backlog grows by the dropped rate, X = offered − capacity = offered × d, without bound.
 * Needs traffic, so it runs after the forward pass. One warning per consumer, ascending id.
 */
export function backlogWarnings(queueIds: Set<string>, edges: Edge[], nodes: Record<string, NodeFlow>): Issue[] {
  const consumeEdges = new Map<string, string[]>(); // consumer ⇒ its incoming queue edges
  for (const edge of edges) {
    if (queueIds.has(edge.source)) consumeEdges.set(edge.target, [...(consumeEdges.get(edge.target) ?? []), edge.id]);
  }
  const warnings: Issue[] = [];
  for (const id of [...consumeEdges.keys()].sort(byId)) {
    const node = nodes[id]!;
    if (node.dropFraction === 0) continue;
    const growth = (node.offered.reads + node.offered.writes) * node.dropFraction;
    warnings.push({
      code: "QUEUE_BACKLOG",
      severity: "warning",
      message: `"${id}" can't keep up: backlog growing at ${growth.toFixed(1)} msg/s. Add instances or a bigger size.`,
      nodeIds: [id],
      edgeIds: consumeEdges.get(id)!.sort(byId),
    });
  }
  return warnings;
}

