// Shared by unit tests that drive passes directly (not through analyze()).
import { effectiveRatios } from "./effective";
import type { Edge, ModelNode } from "./types";

/** Builds stand-in nodes: ids in `lbIds` are load balancers, ids in `caches` are caches (id ⇒ hit rate), the rest fan out. */
export function nodesFor(nodeIds: string[], lbIds: string[] = [], caches: Record<string, number> = {}): ModelNode[] {
  return nodeIds.map((id): ModelNode => {
    const base = { instances: 1, size: "M" as const };
    if (id in caches) return { id, type: "cache", params: { ...base, hitRate: caches[id]! } };
    return { id, type: lbIds.includes(id) ? "lb" : "api", params: base };
  });
}

/** Effective ratios for a test graph (see nodesFor). */
export function ratiosFor(nodeIds: string[], edges: Edge[], lbIds: string[] = [], caches: Record<string, number> = {}) {
  return effectiveRatios(nodesFor(nodeIds, lbIds, caches), edges);
}
