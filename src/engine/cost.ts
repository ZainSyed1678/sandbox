import { figures, figuresOf, type Assumptions } from "./figures";
import { is } from "./registry";
import type { ModelNode, Size } from "./types";

/** D20a: DNS is a flat monthly fee, not per instance. ponytail: provisional. */
const DNS_MONTHLY_USD = 5;

/**
 * D20b: USD/month. Depends only on the design, never on traffic (D20c) or kill switches (D9).
 *   instance nodes: instances × price[size];  sql: (1 + readReplicas) × price[size];  dns: flat;  client: 0.
 */
export function nodeCost(node: ModelNode): number {
  if (is(node, "source")) return 0;
  if (is(node, "resolver")) return DNS_MONTHLY_USD;
  if (is(node, "sqlStore")) return sqlCost(node.params.size, node.params.readReplicas, node.params.assumptions);
  return node.params.instances * figuresOf(node).monthlyUsd;
}

/** D20b: a SQL primary plus R replicas of the same size. */
export function sqlCost(size: Size, readReplicas: number, assumptions?: Assumptions): number {
  return (1 + readReplicas) * figures("sql", size, assumptions).monthlyUsd;
}
