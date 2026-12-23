import { routesClass } from "./effective";
import { byId } from "./order";
import { is } from "./registry";
import type { Edge, Issue, Model, ModelNode, NodeFlow, Roles } from "./types";

/**
 * Computable-but-suspicious designs (D11 warnings). Runs on valid models; never blocks analysis.
 *
 * DOUBLE_COUNT_READS (D5): node n sends reads to cache C and also directly to X, while C sends its
 * misses to X. X then receives every read twice: once directly, once per miss. Usually the direct
 * edge was meant to carry writes only (cache-aside).
 */
export function lintWarnings({ nodes, edges }: Model): Issue[] {
  const warnings: Issue[] = [];
  const caches = new Set(nodes.filter((n) => is(n, "cache")).map((n) => n.id));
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
 * QUEUE_BACKLOG (D15; a topic's subscribers too, D40e): a consumer dropping messages isn't failing users (consume is async),
 * but its backlog grows by the dropped rate, X = offered − capacity = offered × d, without bound.
 * Needs traffic, so it runs after the forward pass. One warning per consumer, ascending id.
 */
export function backlogWarnings({ asyncIds, fixedIds }: Pick<Roles, "asyncIds" | "fixedIds">, edges: Edge[], nodes: Record<string, NodeFlow>): Issue[] {
  const consumeEdges = new Map<string, string[]>(); // consumer ⇒ its incoming queue and topic edges
  for (const edge of edges) {
    if (asyncIds.has(edge.source)) consumeEdges.set(edge.target, [...(consumeEdges.get(edge.target) ?? []), edge.id]);
  }
  const warnings: Issue[] = [];
  for (const id of [...consumeEdges.keys()].sort(byId)) {
    const node = nodes[id]!;
    const growth = (node.offered.reads + node.offered.writes) * node.dropFraction;
    if (growth === 0) continue; // nothing dropped (a dead consumer that receives nothing has d = 1 but no backlog)
    warnings.push({
      code: "QUEUE_BACKLOG",
      severity: "warning",
      message: `"${id}" can't keep up: backlog growing at ${growth.toFixed(1)} msg/s.${fixedIds.has(id) ? "" : " Add instances or a bigger size."}`,
      nodeIds: [id],
      edgeIds: consumeEdges.get(id)!.sort(byId),
    });
  }
  return warnings;
}

/**
 * EXTERNAL_OVER_LIMIT (D40d): calls refused by an outside service. Behind a queue the user's request already
 * succeeded, so nothing else would show them. A stopped service is a failure, not a limit. Ascending id.
 */
export function externalWarnings(nodes: ModelNode[], flows: Record<string, NodeFlow>): Issue[] {
  return nodes
    .filter((n) => is(n, "external"))
    .sort((a, b) => byId(a.id, b.id))
    .flatMap((n): Issue[] => {
      const { offered, dropFraction, status } = flows[n.id]!;
      const refused = (offered.reads + offered.writes) * dropFraction;
      if (status === "down" || refused === 0) return [];
      return [{ code: "EXTERNAL_OVER_LIMIT", severity: "warning", message: `"${n.id}" refuses ${refused.toFixed(1)} calls/s: it allows ${n.params.limit} a second.`, nodeIds: [n.id], edgeIds: [] }];
    });
}

/**
 * SQL replica warnings, ascending node id.
 * STALE_READS (D18d): the primary is down but replicas still serve reads, which nothing updates.
 * REPLICATION_PRESSURE (D16c): the replica pool drops replication traffic, so replicas fall further
 * behind the primary every second. Async: no write fails. X = dropped replication = replication × d.
 */
export function replicaWarnings(nodes: Record<string, NodeFlow>): Issue[] {
  const warnings: Issue[] = [];
  for (const id of Object.keys(nodes).sort(byId)) {
    const pools = nodes[id]!.pools;
    const replicas = pools?.replicas;
    if (!pools || !replicas) continue;
    if (pools.primary.status === "down" && replicas.status !== "down" && replicas.offered.reads > 0) {
      warnings.push({
        code: "STALE_READS",
        severity: "warning",
        message: `The primary of "${id}" is down: replicas still answer reads, but nothing is replicating, so reads may be stale.`,
        nodeIds: [id],
        edgeIds: [],
      });
    }
    if (replicas.dropFraction === 0 || replicas.offered.writes === 0) continue;
    const behind = replicas.offered.writes * replicas.dropFraction;
    warnings.push({
      code: "REPLICATION_PRESSURE",
      severity: "warning",
      message: `Replicas of "${id}" are falling behind by ${behind.toFixed(1)} writes/s. A bigger size, or moving reads to a cache, gives them room.`,
      nodeIds: [id],
      edgeIds: [],
    });
  }
  return warnings;
}
