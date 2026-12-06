import type { Acceptance, Flow } from "./types";

/**
 * D2: a node accepts at most its capacity and drops reads and writes in the same proportion.
 *
 *   offered  = reads + writes
 *   accepted = min(offered, capacity)
 *   d        = 1 − accepted / offered
 *   accepted_k = offered_k × (1 − d)
 *
 * Zero cases (D2 table):
 *   offered = 0, capacity > 0  ⇒ d = 0, offeredLoad = 0,    utilization = 0
 *   offered > 0, capacity = 0  ⇒ d = 1, offeredLoad = null, utilization = 0
 *   offered = 0, capacity = 0  ⇒ d = 1, offeredLoad = 0,    utilization = 0
 */
export function accept(offered: Flow, capacity: number): Acceptance {
  const total = offered.reads + offered.writes;
  const none = { reads: 0, writes: 0 };

  if (capacity === 0) {
    return { status: "down", accepted: none, dropFraction: 1, offeredLoad: total === 0 ? 0 : null, utilization: 0 };
  }
  if (total === 0) {
    return { status: "idle", accepted: none, dropFraction: 0, offeredLoad: 0, utilization: 0 };
  }

  const acceptedTotal = Math.min(total, capacity);
  const keep = acceptedTotal / total; // = 1 − d
  return {
    status: "active",
    accepted: { reads: offered.reads * keep, writes: offered.writes * keep },
    dropFraction: 1 - keep,
    offeredLoad: total / capacity,
    utilization: acceptedTotal / capacity,
  };
}
