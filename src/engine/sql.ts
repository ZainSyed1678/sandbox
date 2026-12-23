import { accept } from "./accept";
import type { Flow, NodeFlow, PoolFlow, SqlPools } from "./types";

export interface SqlParams {
  readReplicas: number;
  replicationCost: number;
  /** Capacity of one instance (ops/s); with shards, of one instance in every shard (D40g). */
  capacity: number;
  /** D9a/D18: the primary has no capacity; replicas keep their own. No automatic promotion. */
  primaryKilled: boolean;
}

/**
 * D5c + D16: SQL two-pool acceptance (documented exception to one capacity per node).
 *
 *   R = 0:  the primary serves reads and writes (ordinary D2 acceptance).
 *   R > 0:  primary  offered = writes                                       capacity = 1 instance
 *           replicas offered = reads + acceptedPrimaryWrites × cost × R     capacity = R instances
 *
 * Primary killed (D9a): primary capacity 0, so nothing is accepted and nothing replicates.
 * Only accepted writes replicate. Replication dropped by the replica pool never fails a write (async).
 * Top level: user traffic (replication excluded); load figures from the binding pool (busier; tie ⇒ primary).
 */
export function sqlAccept(
  offered: Flow,
  { readReplicas: R, replicationCost, capacity, primaryKilled }: SqlParams,
): NodeFlow & { pools: SqlPools } {
  const capacities = poolCapacities({ readReplicas: R, replicationCost, capacity, primaryKilled });
  if (R === 0) {
    const primary = pool(offered, capacities.primary);
    const d = primary.dropFraction;
    return { ...primary, classDrop: { reads: d, writes: d }, pools: { primary, replicas: null } };
  }

  const primary = pool({ reads: 0, writes: offered.writes }, capacities.primary);
  const replicas = pool({ reads: offered.reads, writes: primary.accepted.writes * replicationCost * R }, capacities.replicas);
  const binding = load(replicas) > load(primary) ? replicas : primary;

  const accepted = { reads: replicas.accepted.reads, writes: primary.accepted.writes };
  const total = offered.reads + offered.writes;
  return {
    status: binding.status,
    offered,
    accepted,
    dropFraction: total === 0 ? binding.dropFraction : 1 - (accepted.reads + accepted.writes) / total,
    offeredLoad: binding.offeredLoad,
    utilization: binding.utilization,
    classDrop: { reads: replicas.dropFraction, writes: primary.dropFraction },
    pools: { primary, replicas },
  };
}

/** D5c: one primary instance; R replica instances. A killed primary has none (D9a). */
export const poolCapacities = ({ readReplicas, capacity, primaryKilled }: SqlParams) => ({
  primary: primaryKilled ? 0 : capacity,
  replicas: readReplicas * capacity,
});

const pool = (offered: Flow, capacity: number): PoolFlow => ({ offered, ...accept(offered, capacity) });

/** Offered load for comparison; "down with traffic" (null) is the most loaded. */
export const load = (p: { offeredLoad: number | null }) => p.offeredLoad ?? Infinity;
