import { sqlCost } from "./cost";
import { figures, figuresOf, type Assumptions } from "./figures";
import { is } from "./registry";
import type { ModelNode, Potential, Recommendation, Size } from "./types";

const SIZES: Size[] = ["S", "M", "L"];
const DEFAULT_TARGET = 0.7; // D10d / D19e
const MAX_SHARDS = 100; // D40g, as in schema.ts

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
 * D21 (supersedes D19d's SQL rule). τ applies to every pool; D = potential demand.
 *   Within target today ⇒ null (spare replicas keep reads alive when the primary fails).
 *   Otherwise, per size: the fewest replicas that meet τ (0 if everything fits; D10d formula if the writes fit
 *   and room is left), then the cheapest by D20 cost. Ties: fewer instances, then smaller size (SIZES order).
 *   D40g: capacities are those of the shards it has. Writes over L ⇒ L and the fewest shards for which the same rule
 *   finds replicas; shards are never lowered.
 *   None feasible: over 100 shards ⇒ size null; else L with replicas null. Either way the cost delta is null.
 */
export function sqlRecommendation(
  reads: number,
  writes: number,
  { size, readReplicas, replicationCost, shards = 1, assumptions }: { size: Size; readReplicas: number; replicationCost: number; shards?: number | undefined; assumptions?: Assumptions | undefined },
  target: number,
): Recommendation | null {
  const capacity = (s: Size, n = shards) => n * figures("sql", s, assumptions).capacity;
  const room = (s: Size, n = shards) => target * capacity(s, n);
  const cost = (s: Size, r: number, n = shards) => sqlCost(s, r, assumptions, n);
  const meets = (s: Size, r: number) =>
    r === 0 ? reads + writes <= room(s) : writes <= room(s) && reads / r + writes * replicationCost <= room(s);
  if (meets(size, readReplicas)) return null;
  /** The fewest replicas that meet τ at this size and shard count; null when none do. */
  const fewest = (s: Size, n = shards) =>
    reads + writes <= room(s, n) ? 0 : writes <= room(s, n) ? replicasNeeded(reads, writes, replicationCost, capacity(s, n), target) : null;

  let best: { size: Size; replicas: number } | null = null;
  for (const s of SIZES) {
    const replicas = fewest(s);
    if (replicas === null) continue;
    const price = cost(s, replicas);
    const bestPrice = best && cost(best.size, best.replicas);
    if (!best || price < bestPrice! || (price === bestPrice && replicas < best.replicas)) best = { size: s, replicas };
  }

  if (writes > room("L")) {
    for (let n = shards + 1; n <= MAX_SHARDS; n++) {
      const replicas = fewest("L", n);
      if (replicas === null) continue;
      return {
        kind: "sql",
        size: { current: size, needed: "L" },
        replicas: { current: readReplicas, needed: replicas },
        shards: { current: shards, needed: n },
        monthlyCostDeltaUsd: cost("L", replicas, n) - cost(size, readReplicas),
      };
    }
  }

  const needed = best ?? { size: writes > room("L") ? null : ("L" as Size), replicas: null };
  return {
    kind: "sql",
    size: { current: size, needed: needed.size },
    replicas: { current: readReplicas, needed: needed.replicas },
    monthlyCostDeltaUsd: best ? cost(best.size, best.replicas) - cost(size, readReplicas) : null,
  };
}

/** D19d: a node's recommendation from its potential demand, or null (no demand, nothing to change, or not sizeable). */
export function recommendationFor(node: ModelNode, potential: Potential, target = DEFAULT_TARGET): Recommendation | null {
  const { reads, writes } = potential.demand;
  if (reads + writes === 0) return null;
  if (is(node, "source") || is(node, "resolver") || is(node, "external") || is(node, "limiter")) return null; // D40d, D40f: a limit isn't a size
  if (is(node, "sqlStore")) return sqlRecommendation(reads, writes, node.params, target);
  const current = node.params.instances;
  const { capacity, monthlyUsd } = figuresOf(node);
  const needed = instancesNeeded(reads + writes, capacity, target);
  if (needed === current) return null;
  const monthlyCostDeltaUsd = (needed - current) * monthlyUsd; // D20e
  return { kind: "instances", current, needed, scaleDown: needed < current, monthlyCostDeltaUsd };
}
