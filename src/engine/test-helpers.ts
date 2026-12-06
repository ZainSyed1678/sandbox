// Shared by unit tests that drive passes directly (not through analyze()).
import { effectiveRatios, rolesOf } from "./effective";
import type { Edge, ModelNode } from "./types";

/** Which test ids get special roles; everything else is a plain fan-out node. */
export interface RoleSpec {
  lb?: string[];
  queue?: string[];
  dns?: string[];
  /** id ⇒ hit rate */
  cache?: Record<string, number>;
}

/** Builds stand-in nodes for a test graph. */
export function nodesFor(nodeIds: string[], spec: RoleSpec = {}): ModelNode[] {
  return nodeIds.map((id): ModelNode => {
    const base = { instances: 1, size: "M" as const };
    if (spec.cache && id in spec.cache) return { id, type: "cache", params: { ...base, hitRate: spec.cache[id]! } };
    if (spec.lb?.includes(id)) return { id, type: "lb", params: base };
    if (spec.queue?.includes(id)) return { id, type: "queue", params: base };
    if (spec.dns?.includes(id)) return { id, type: "dns", params: {} };
    return { id, type: "api", params: base };
  });
}

export const ratiosFor = (nodeIds: string[], edges: Edge[], spec: RoleSpec = {}) => effectiveRatios(nodesFor(nodeIds, spec), edges);
export const rolesFor = (nodeIds: string[], spec: RoleSpec = {}) => rolesOf(nodesFor(nodeIds, spec));
