import { sqlCost } from "./cost";
import { figures, figuresOf, type Assumptions } from "./figures";
import { is } from "./registry";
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
 * D21 (supersedes D19d's SQL rule). τ applies to every pool; D = potential demand.
 *   Within target today ⇒ null (spare replicas keep reads alive when the primary fails).
 *   Otherwise, per size: the fewest replicas that meet τ (0 if everything fits; D10d formula if the writes fit
 *   and room is left), then the cheapest by D20 cost. Ties: fewer instances, then smaller size (SIZES order).
 *   None feasible: writes over L ⇒ size null; else L with replicas null. Either way the cost delta is null.
 */
export function sqlRecommendation(
  reads: number,
  writes: number,
  { size, readReplicas, replicationCost, assumptions }: { size: Size; readReplicas: number; replicationCost: number; assumptions?: Assumptions | undefined },
  target: number,
): Recommendation | null {
  const capacity = (s: Size) => figures("sql", s, assumptions).capacity;
  const room = (s: Size) => target * capacity(s);
  const meets = (s: Size, r: number) =>
    r === 0 ? reads + writes <= room(s) : writes <= room(s) && reads / r + writes * replicationCost <= room(s);
  if (meets(size, readReplicas)) return null;

  let best: { size: Size; replicas: number } | null = null;
  for (const s of SIZES) {
    const replicas = reads + writes <= room(s) ? 0 : writes <= room(s) ? replicasNeeded(reads, writes, replicationCost, capacity(s), target) : null;
    if (replicas === null) continue;
    const cost = sqlCost(s, replicas, assumptions);
    const bestCost = best && sqlCost(best.size, best.replicas, assumptions);
    if (!best || cost < bestCost! || (cost === bestCost && replicas < best.replicas)) best = { size: s, replicas };
  }

  const needed = best ?? { size: writes > room("L") ? null : ("L" as Size), replicas: null };
  return {
    kind: "sql",
    size: { current: size, needed: needed.size },
    replicas: { current: readReplicas, needed: needed.replicas },
    monthlyCostDeltaUsd: best ? sqlCost(best.size, best.replicas, assumptions) - sqlCost(size, readReplicas, assumptions) : null,
  };
}

/** D19d: a node's recommendation from its potential demand, or null (no demand, nothing to change, or not sizeable). */
export function recommendationFor(node: ModelNode, potential: Potential, target = DEFAULT_TARGET): Recommendation | null {
  const { reads, writes } = potential.demand;
  if (reads + writes === 0) return null;
  if (is(node, "source") || is(node, "resolver")) return null;
  if (is(node, "sqlStore")) return sqlRecommendation(reads, writes, node.params, target);
  const current = node.params.instances;
  const { capacity, monthlyUsd } = figuresOf(node);
  const needed = instancesNeeded(reads + writes, capacity, target);
  if (needed === current) return null;
  const monthlyCostDeltaUsd = (needed - current) * monthlyUsd; // D20e
  return { kind: "instances", current, needed, scaleDown: needed < current, monthlyCostDeltaUsd };
}
