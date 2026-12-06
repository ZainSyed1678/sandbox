import type { Size } from "./types";

/**
 * Component data for the M1 walking skeleton: client (source), api (compute), sql (sqlStore, primary only).
 * ponytail: PROVISIONAL numbers (round, order-of-magnitude). Final defaults + sources are an open decision.
 */
export const REGISTRY = {
  api: { capacityPerInstance: { S: 250, M: 500, L: 1000 } satisfies Record<Size, number>, baseLatencyMs: 5 },
  sql: { capacityPerInstance: { S: 500, M: 1000, L: 2000 } satisfies Record<Size, number>, baseLatencyMs: 10 },
} as const;
