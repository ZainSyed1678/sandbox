import type { Size } from "./types";

/**
 * Component data: client (source), api (compute), lb (loadBalancer), queue, worker (compute), cache, sql (sqlStore; replicas via sqlAccept), nosql (store).
 * ponytail: PROVISIONAL numbers (round, order-of-magnitude). Final defaults + sources are an open decision.
 */
export const REGISTRY = {
  api: { capacityPerInstance: { S: 250, M: 500, L: 1000 } satisfies Record<Size, number>, baseLatencyMs: 5 },
  lb: { capacityPerInstance: { S: 5000, M: 10000, L: 20000 } satisfies Record<Size, number>, baseLatencyMs: 1 },
  queue: { capacityPerInstance: { S: 5000, M: 10000, L: 20000 } satisfies Record<Size, number>, baseLatencyMs: 5 },
  worker: { capacityPerInstance: { S: 50, M: 100, L: 200 } satisfies Record<Size, number>, baseLatencyMs: 50 },
  cache: { capacityPerInstance: { S: 25000, M: 50000, L: 100000 } satisfies Record<Size, number>, baseLatencyMs: 0.5 },
  sql: { capacityPerInstance: { S: 500, M: 1000, L: 2000 } satisfies Record<Size, number>, baseLatencyMs: 10 },
  nosql: { capacityPerInstance: { S: 2000, M: 4000, L: 8000 } satisfies Record<Size, number>, baseLatencyMs: 5 },
} as const;
