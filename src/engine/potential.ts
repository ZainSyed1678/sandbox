import { forwardPass } from "./forward";
import { load, poolCapacities, type SqlParams } from "./sql";
import type { Edge, Flow, PerClass, Potential } from "./types";

export interface NodePotential extends Potential {
  pools?: { primary: Potential; replicas: Potential | null };
}

/**
 * D10a: the unconstrained pass. The same forward pass with every capacity unlimited, except that
 * killed nodes stay at 0 and health-check routing stays (`ratios` already reflect it): potential demand
 * is conditional on the current failures. Loads are then measured against the real capacities.
 * SQL replication therefore uses unconstrained primary writes (D10d).
 */
export function potentialPass(
  order: string[],
  capacity: Record<string, number>,
  edges: Edge[],
  ratios: Record<string, PerClass<number>>,
  demand: Record<string, Flow>,
  sql: Record<string, SqlParams>,
  passThrough: Set<string> = new Set(), // D31c: a dead cache with fallback passes its demand on
  limiterIds: Set<string> = new Set(), // D40f: a limit is chosen, so parts behind it are sized for what it lets through
): Record<string, NodePotential> {
  const unlimited = (c: number) => (c === 0 ? 0 : Infinity);
  const capacityUnlimited = Object.fromEntries(Object.entries(capacity).map(([id, c]) => [id, limiterIds.has(id) ? c : unlimited(c)]));
  const sqlUnlimited = Object.fromEntries(Object.entries(sql).map(([id, p]) => [id, { ...p, capacity: unlimited(p.capacity) }]));
  const forward = forwardPass(order, capacityUnlimited, edges, ratios, demand, sqlUnlimited, undefined, passThrough);

  const result: Record<string, NodePotential> = {};
  for (const id of order) {
    const node = forward.nodes[id]!;
    const params = sql[id];
    if (!node.pools || !params) {
      result[id] = potential(node.offered, capacity[id]!);
      continue;
    }
    const capacities = poolCapacities(params);
    const primary = potential(node.pools.primary.offered, capacities.primary);
    const replicas = node.pools.replicas && potential(node.pools.replicas.offered, capacities.replicas);
    const binding = replicas && load(replicas) > load(primary) ? replicas : primary; // D16b, tie ⇒ primary
    result[id] = { demand: node.offered, offeredLoad: binding.offeredLoad, pools: { primary, replicas } };
  }
  return result;
}

/** D2 load rules against the real capacity. */
function potential(demand: Flow, capacity: number): Potential {
  const total = demand.reads + demand.writes;
  return { demand, offeredLoad: capacity === 0 ? (total === 0 ? 0 : null) : total / capacity };
}
