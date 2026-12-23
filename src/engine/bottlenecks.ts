import { byId } from "./order";
import { BEHAVIOUR } from "./registry";
import type { Bottleneck, Issue, ModelNode, NodeResult } from "./types";

interface Candidate {
  nodeId: string;
  pool: Bottleneck["pool"];
  position: number;
  current: number;
  potential: number;
}

const POOL_RANK = { primary: 0, replicas: 1 } as const;

/**
 * D10b + D19b: the highest current and the highest potential offered load (> 0).
 * Candidates: capacity-bearing nodes, with SQL pools ranked separately. Clients and DNS (unlimited), limiters (D40f: a chosen limit)
 * and anything down (capacity 0: a failure, not a bottleneck) are excluded.
 * Ties: earlier topological position (upstream masks downstream), then lower id, then primary before replicas.
 */
export function findBottlenecks(order: string[], types: Map<string, ModelNode["type"]>, nodes: Record<string, NodeResult>) {
  const candidates: Candidate[] = [];
  order.forEach((nodeId, position) => {
    const behaviour = BEHAVIOUR[types.get(nodeId)!];
    if (behaviour === "source" || behaviour === "resolver" || behaviour === "limiter") return;
    const node = nodes[nodeId]!;
    const parts = node.pools
      ? ([["primary", node.pools.primary], ["replicas", node.pools.replicas]] as const)
      : ([[null, node]] as const);
    for (const [pool, part] of parts) {
      if (!part || part.status === "down") continue;
      // Not down ⇒ capacity > 0 ⇒ both loads are numbers.
      candidates.push({ nodeId, pool, position, current: part.offeredLoad!, potential: part.potential.offeredLoad! });
    }
  });

  const top = (key: "current" | "potential"): Bottleneck | null => {
    const ranked = candidates
      .filter((c) => c[key] > 0)
      .sort(
        (a, b) =>
          b[key] - a[key] ||
          a.position - b.position ||
          byId(a.nodeId, b.nodeId) ||
          (a.pool ? POOL_RANK[a.pool] : 0) - (b.pool ? POOL_RANK[b.pool] : 0),
      );
    const best = ranked[0];
    return best ? { nodeId: best.nodeId, pool: best.pool, offeredLoad: best[key] } : null;
  };
  return { current: top("current"), potential: top("potential") };
}

/** D10b: the potential bottleneck differs from the current one: fixing the current one moves the problem. */
export function hiddenBottleneckWarnings({ current, potential }: { current: Bottleneck | null; potential: Bottleneck | null }): Issue[] {
  if (!current || !potential || (current.nodeId === potential.nodeId && current.pool === potential.pool)) return [];
  const name = (b: Bottleneck) => (b.pool ? `"${b.nodeId}" (${b.pool})` : `"${b.nodeId}"`);
  const percent = Math.round(potential.offeredLoad * 100);
  return [
    {
      code: "HIDDEN_BOTTLENECK",
      severity: "warning",
      message: `${name(potential)} would be at ${percent}% if ${name(current)} kept up. Scaling ${name(current)} alone moves the problem.`,
      nodeIds: [potential.nodeId, current.nodeId],
      edgeIds: [],
    },
  ];
}
