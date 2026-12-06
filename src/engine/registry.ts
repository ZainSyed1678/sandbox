import type { Size } from "./types";

/**
 * Component data: client (source), api (compute), lb (loadBalancer), queue, worker (compute), cache, sql (sqlStore; replicas via sqlAccept), nosql (store).
 * ponytail: PROVISIONAL numbers (round, order-of-magnitude). Final defaults + sources are an open decision.
 * monthlyCostPerInstance: USD/month (D20a). DNS (flat) and client (free) prices live in cost.ts.
 */
export const REGISTRY = {
  api: { capacityPerInstance: { S: 250, M: 500, L: 1000 } satisfies Record<Size, number>, baseLatencyMs: 5, monthlyCostPerInstance: { S: 50, M: 100, L: 200 } satisfies Record<Size, number> },
  lb: { capacityPerInstance: { S: 5000, M: 10000, L: 20000 } satisfies Record<Size, number>, baseLatencyMs: 1, monthlyCostPerInstance: { S: 20, M: 40, L: 80 } satisfies Record<Size, number> },
  queue: { capacityPerInstance: { S: 5000, M: 10000, L: 20000 } satisfies Record<Size, number>, baseLatencyMs: 5, monthlyCostPerInstance: { S: 30, M: 60, L: 120 } satisfies Record<Size, number> },
  worker: { capacityPerInstance: { S: 50, M: 100, L: 200 } satisfies Record<Size, number>, baseLatencyMs: 50, monthlyCostPerInstance: { S: 50, M: 100, L: 200 } satisfies Record<Size, number> },
  cache: { capacityPerInstance: { S: 25000, M: 50000, L: 100000 } satisfies Record<Size, number>, baseLatencyMs: 0.5, monthlyCostPerInstance: { S: 40, M: 80, L: 160 } satisfies Record<Size, number> },
  sql: { capacityPerInstance: { S: 500, M: 1000, L: 2000 } satisfies Record<Size, number>, baseLatencyMs: 10, monthlyCostPerInstance: { S: 100, M: 200, L: 400 } satisfies Record<Size, number> },
  nosql: { capacityPerInstance: { S: 2000, M: 4000, L: 8000 } satisfies Record<Size, number>, baseLatencyMs: 5, monthlyCostPerInstance: { S: 80, M: 160, L: 320 } satisfies Record<Size, number> },
} as const;
