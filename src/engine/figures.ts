import { ASSUMPTIONS } from "./registry";
import type { ModelNode, Size } from "./types";

/** The types with a size: everything but clients and DNS. */
export type SizedType = keyof typeof ASSUMPTIONS;
export type SizedNode = Extract<ModelNode, { type: SizedType }>;
export type AssumptionKey = "workMs" | "waitMs" | "limitPerUnit" | "latencyMs" | "pricePerUnit";
/** A node's own values; an absent input uses the part's default. */
export type Assumptions = { [K in AssumptionKey]?: number | undefined };
export interface Figures {
  /** Requests a second, per instance (a SQL node: per copy). */
  capacity: number;
  /** D4's S: time to serve one request when nothing waits. */
  latencyMs: number;
  /** USD a month, per instance. */
  monthlyUsd: number;
}

/** D40b: cores in a machine, or blocks of a rented part's limit. */
export const UNITS = { S: 1, M: 2, L: 4 } as const satisfies Record<Size, number>;

export const isSized = (node: ModelNode): node is SizedNode => node.type in ASSUMPTIONS;

/** The inputs in use: the part's defaults with the node's own values over them. */
export function assumptionsFor(type: SizedType, own: Assumptions = {}): Assumptions {
  const inputs: Assumptions = { ...ASSUMPTIONS[type] };
  for (const key of Object.keys(inputs) as AssumptionKey[]) inputs[key] = own[key] ?? inputs[key];
  return inputs;
}

/**
 * D40b: the one place a part's capacity, latency and price come from, so a changed assumption can't be missed.
 *   cores:  units × 1000 ÷ workMs,  workMs + waitMs,  units × pricePerUnit
 *   rented: units × limitPerUnit,   latencyMs,        units × pricePerUnit
 */
export function figures(type: SizedType, size: Size, own?: Assumptions): Figures {
  const units = UNITS[size];
  const a = assumptionsFor(type, own);
  const monthlyUsd = units * a.pricePerUnit!;
  return a.workMs === undefined
    ? { capacity: units * a.limitPerUnit!, latencyMs: a.latencyMs!, monthlyUsd }
    : { capacity: (units * 1000) / a.workMs, latencyMs: a.workMs + a.waitMs!, monthlyUsd };
}

export const figuresOf = (node: SizedNode): Figures => figures(node.type, node.params.size, node.params.assumptions);

/** The inputs this node has changed from its part's defaults, in table order. */
export function changedAssumptions(node: ModelNode): AssumptionKey[] {
  if (!isSized(node)) return [];
  const own: Assumptions = node.params.assumptions ?? {};
  const defaults: Assumptions = ASSUMPTIONS[node.type];
  return (Object.keys(defaults) as AssumptionKey[]).filter((k) => own[k] !== undefined && own[k] !== defaults[k]);
}
