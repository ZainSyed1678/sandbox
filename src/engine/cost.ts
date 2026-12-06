import { REGISTRY } from "./registry";
import type { ModelNode, Size } from "./types";

/** D20a: DNS is a flat monthly fee, not per instance. ponytail: provisional. */
const DNS_MONTHLY_USD = 5;

/**
 * D20b: USD/month. Depends only on the design, never on traffic (D20c) or kill switches (D9).
 *   instance nodes: instances × price[size];  sql: (1 + readReplicas) × price[size];  dns: flat;  client: 0.
 */
export function nodeCost(node: ModelNode): number {
  switch (node.type) {
    case "client":
      return 0;
    case "dns":
      return DNS_MONTHLY_USD;
    case "sql":
      return sqlCost(node.params.size, node.params.readReplicas);
    default:
      return node.params.instances * REGISTRY[node.type].monthlyCostPerInstance[node.params.size];
  }
}

/** D20b: a SQL primary plus R replicas of the same size. */
export function sqlCost(size: Size, readReplicas: number): number {
  return (1 + readReplicas) * REGISTRY.sql.monthlyCostPerInstance[size];
}
