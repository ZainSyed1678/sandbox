// Shared by unit tests that drive passes directly (not through analyze()).
import { effectiveRatios } from "./effective";
import type { Edge, ModelNode } from "./types";

/** Effective ratios for a test graph: ids in `lbIds` are load balancers, everything else fans out. */
export function ratiosFor(nodeIds: string[], edges: Edge[], lbIds: string[] = []) {
  const nodes = nodeIds.map(
    (id): ModelNode => ({ id, type: lbIds.includes(id) ? "lb" : "api", params: { instances: 1, size: "M" } }),
  );
  return effectiveRatios(nodes, edges);
}
