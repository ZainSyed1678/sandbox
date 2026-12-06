import { sqlCost } from "./cost";
import { REGISTRY } from "./registry";
import type { ModelNode, Potential, Recommendation, Size } from "./types";

const SIZES: Size[] = ["S", "M", "L"];
const DEFAULT_TARGET = 0.7; // D10d / D19e

/** D10d: instances so that potential demand D runs at τ. Never fewer than 1. */
export function instancesNeeded(demand: number, capacityPerInstance: number, target: number): number {
  return Math.max(1, Math.ceil(demand / (capacityPerInstance * target)));
}

/**
 * D10d: each replica applies every write (D_w × cost) and takes a share of the reads, so
 *   R = ⌈D_reads / (τ·cap − D_w·cost)⌉;   no room left after replication ⇒ null.
 */
export function replicasNeeded(reads: number, writes: number, replicationCost: number, capacity: number, target: number): number | null {
  const room = target * capacity - writes * replicationCost;
  return room <= 0 ? null : Math.ceil(reads / room);
}

/**
 * D10d + D19d. Sizes come from the registry; τ applies to every pool.
 *   R = 0: smallest size for reads + writes. None fits ⇒ L plus replicas.
 *   R > 0: smallest size for writes (none ⇒ null), then replicas at that size (L if none).
 * Returns null when nothing would change.
 * D20e: monthlyCostDeltaUsd = cost at the needed size and replicas − current cost; null when either is null.
 */
export function sqlRecommendation(
  reads: number,
  writes: number,
  { size, readReplicas, replicationCost }: { size: Size; readReplicas: number; replicationCost: number },
  target: number,
): Recommendation | null {
  const capacity = (s: Size) => REGISTRY.sql.capacityPerInstance[s];
  const fits = (demand: number) => SIZES.find((s) => capacity(s) * target >= demand) ?? null;

  let needed: { size: Size | null; replicas: number | null };
  if (readReplicas === 0) {
    const s = fits(reads + writes);
    needed = s ? { size: s, replicas: 0 } : { size: "L", replicas: replicasNeeded(reads, writes, replicationCost, capacity("L"), target) };
  } else {
    const s = fits(writes);
    needed = { size: s, replicas: replicasNeeded(reads, writes, replicationCost, capacity(s ?? "L"), target) };
  }
  if (needed.size === size && needed.replicas === readReplicas) return null;
  const monthlyCostDeltaUsd =
    needed.size === null || needed.replicas === null ? null : sqlCost(needed.size, needed.replicas) - sqlCost(size, readReplicas);
  return {
    kind: "sql",
    size: { current: size, needed: needed.size },
    replicas: { current: readReplicas, needed: needed.replicas },
    monthlyCostDeltaUsd,
  };
}

/** D19d: a node's recommendation from its potential demand, or null (no demand, nothing to change, or not sizeable). */
export function recommendationFor(node: ModelNode, potential: Potential, target = DEFAULT_TARGET): Recommendation | null {
  const { reads, writes } = potential.demand;
  if (reads + writes === 0) return null;
  switch (node.type) {
    case "client":
    case "dns":
      return null;
    case "sql":
      return sqlRecommendation(reads, writes, node.params, target);
    default: {
      const current = node.params.instances;
      const { capacityPerInstance, monthlyCostPerInstance } = REGISTRY[node.type];
      const needed = instancesNeeded(reads + writes, capacityPerInstance[node.params.size], target);
      if (needed === current) return null;
      const monthlyCostDeltaUsd = (needed - current) * monthlyCostPerInstance[node.params.size]; // D20e
      return { kind: "instances", current, needed, scaleDown: needed < current, monthlyCostDeltaUsd };
    }
  }
}
