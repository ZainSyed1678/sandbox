import { describe, expect, it } from "vitest";
import { accept } from "./accept";
import { analyze } from "./analyze";
import { sqlAccept } from "./sql";
import type { AnalysisResult, Size } from "./types";

// D5c / D16 two-pool model. capacity = capacity per instance (provisional sql M = 1000, S = 500 ops/s).
const pools = (reads: number, writes: number, readReplicas: number, capacity = 1000, replicationCost = 1) =>
  sqlAccept({ reads, writes }, { readReplicas, replicationCost, capacity, primaryKilled: false });

describe("D5c/D16 sqlAccept: R = 0 (primary only)", () => {
  it("identical to an ordinary node; no replica pool", () => {
    const r = pools(800, 200, 0);
    const { status, accepted, dropFraction, offeredLoad, utilization } = accept({ reads: 800, writes: 200 }, 1000);
    expect(r).toMatchObject({ status, accepted, dropFraction, offeredLoad, utilization });
    expect(r.pools.replicas).toBeNull();
    expect(r.pools.primary.offered).toEqual({ reads: 800, writes: 200 });
  });

  it("overloaded: reads and writes dropped in the same proportion (1500 r + 500 w vs 1000 ⇒ d 0.5)", () => {
    const r = pools(1500, 500, 0);
    expect(r.classDrop.reads).toBeCloseTo(0.5);
    expect(r.classDrop.writes).toBeCloseTo(0.5);
  });
});

describe("D5c/D16 sqlAccept: R > 0", () => {
  it("R = 2: primary takes writes only; replica pool offered = reads + 2 × accepted writes", () => {
    const r = pools(800, 200, 2);
    expect(r.pools.primary.offered).toEqual({ reads: 0, writes: 200 });
    expect(r.pools.primary.utilization).toBeCloseTo(0.2);
    // pool: 800 reads + 400 replication vs 2 × 1000 ⇒ 0.6. Replication is shown as the pool's writes.
    expect(r.pools.replicas!.offered).toEqual({ reads: 800, writes: 400 });
    expect(r.pools.replicas!.offeredLoad).toBeCloseTo(0.6);
    // Top level: user traffic, load of the busier pool.
    expect(r.offered).toEqual({ reads: 800, writes: 200 });
    expect(r.accepted).toEqual({ reads: 800, writes: 200 });
    expect(r.offeredLoad).toBeCloseTo(0.6);
    expect(r.dropFraction).toBe(0);
  });

  it("replicationCost scales replication: R = 2, cost 0.5, 200 writes ⇒ 200 replication ops", () => {
    expect(pools(0, 200, 2, 1000, 0.5).pools.replicas!.offered.writes).toBeCloseTo(200);
  });

  it("only accepted writes replicate: primary accepts 500 of 1000 ⇒ replication based on 500", () => {
    const r = pools(0, 1000, 2, 500);
    expect(r.pools.primary.dropFraction).toBeCloseTo(0.5);
    expect(r.pools.replicas!.offered.writes).toBeCloseTo(1000); // 500 × 2, not 1000 × 2
    expect(r.classDrop).toEqual({ reads: 0, writes: 0.5 });
    // Primary 200% is busier than replicas 100%.
    expect(r.offeredLoad).toBeCloseTo(2);
    expect(r.status).toBe("active");
  });

  it("replica pool saturated: reads and replication dropped proportionally; writes unaffected", () => {
    // R = 1: 900 reads + 200 replication vs 1000 ⇒ d = 1/11.
    const r = pools(900, 200, 1);
    expect(r.pools.replicas!.dropFraction).toBeCloseTo(1 / 11);
    expect(r.pools.replicas!.accepted.writes).toBeCloseTo(2000 / 11); // replication kept
    expect(r.classDrop.reads).toBeCloseTo(1 / 11);
    expect(r.classDrop.writes).toBe(0);
    expect(r.offeredLoad).toBeCloseTo(1.1);
    // User traffic dropped: 900/11 of 1100 offered.
    expect(r.dropFraction).toBeCloseTo(900 / 11 / 1100);
  });

  it("no traffic ⇒ idle, no NaN", () => {
    const r = pools(0, 0, 2);
    expect(r.status).toBe("idle");
    expect(r.dropFraction).toBe(0);
    expect(r.classDrop).toEqual({ reads: 0, writes: 0 });
  });

  it("equal load in both pools ⇒ the primary is the binding pool (D16 tie-break)", () => {
    // Primary: 500 / 1000 = 0.5.  Replicas (R = 2): 0 reads + 2 × 500 replication vs 2000 = 0.5.
    const r = pools(0, 500, 2);
    expect(r.pools.primary.offeredLoad).toBeCloseTo(0.5);
    expect(r.pools.replicas!.offeredLoad).toBeCloseTo(0.5);
    expect(r.utilization).toBe(r.pools.primary.utilization);
  });
});

/** Client → db directly (users × 6 rpm). hop 1 ms, fastFail 1 ms. Registry: sql M = 1000 ops/s, 10 ms. */
function direct(totalUsers: number, readRatio: number, db: { readReplicas: number; size?: Size; replicationCost?: number }): AnalysisResult {
  const r = analyze({
    settings: { totalUsers, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio } },
      { id: "db", type: "sql", params: { size: db.size ?? "M", readReplicas: db.readReplicas, replicationCost: db.replicationCost ?? 1 } },
    ],
    edges: [{ id: "client->db", source: "client", target: "db", ratio: 1 }],
  });
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}

describe("D18 sqlAccept: primary killed", () => {
  it("R = 2: primary has no capacity; replicas serve all reads; replication 0", () => {
    const r = sqlAccept({ reads: 800, writes: 200 }, { readReplicas: 2, replicationCost: 1, capacity: 1000, primaryKilled: true });
    expect(r.classDrop).toEqual({ reads: 0, writes: 1 });
    expect(r.pools.replicas!.offered).toEqual({ reads: 800, writes: 0 });
    expect(r.offeredLoad).toBeNull(); // binding pool = the primary, down with traffic ("no capacity")
  });
});

describe("D16 SQL pools end to end (latency, success, results)", () => {
  it("healthy, R = 2: reads wait in the replica pool, writes at the primary", () => {
    // 1000 rps: 800 r / 200 w. Primary 200/1000 ⇒ W = 10/0.8 = 12.5. Replicas (800 + 400)/2000 = 0.6 ⇒ W = 25.
    const r = direct(10_000, 0.8, { readReplicas: 2 });
    const db = r.nodes.db!;
    expect(db.pools!.primary.meanMs).toBeCloseTo(12.5);
    expect(db.pools!.primary.p50Ms).toBeCloseTo(12.5 * Math.LN2);
    expect(db.pools!.replicas!.meanMs).toBeCloseTo(25);
    expect(db.latency.meanMs).toBeCloseTo(25); // top level = binding pool (replicas)
    expect(db.latency.endToEndMs.reads).toBeCloseTo(25);
    expect(db.latency.endToEndMs.writes).toBeCloseTo(12.5);
    expect(r.overall.latencyMs.reads).toBeCloseTo(26); // + 1 ms hop
    expect(r.overall.latencyMs.writes).toBeCloseTo(13.5);
    expect(r.warnings).toEqual([]);
  });

  it("primary overloaded: writes fail and are slow; reads are untouched", () => {
    // 2000 rps: 400 r / 1600 w, R = 2, cost 0.5. Primary 1600 vs 1000 ⇒ d 0.375, saturated, W = 10/0.01 = 1000.
    // Replicas: 400 + 1000 × 0.5 × 2 = 1400 vs 2000 ⇒ 0.7, W = 33.33.
    const r = direct(20_000, 0.2, { readReplicas: 2, replicationCost: 0.5 });
    expect(r.nodes.db!.offeredLoad).toBeCloseTo(1.6);
    expect(r.overall.success.writes).toBeCloseTo(0.625);
    expect(r.overall.success.reads).toBe(1);
    // writes: 1 + 0.625 × 1000 + 0.375 × 1 = 626.375;  reads: 1 + 33.33
    expect(r.overall.latencyMs.writes).toBeCloseTo(626.375, 3);
    expect(r.overall.latencyMs.reads).toBeCloseTo(34.3333, 3);
    expect(r.nodes.client!.latency.unreliable).toEqual({ reads: false, writes: true });
    expect(r.warnings).toEqual([]); // the replicas keep up
  });

  it("replica pool saturated: reads partly fail, writes unaffected, REPLICATION_PRESSURE", () => {
    // 1100 rps: 900 r / 200 w, R = 1. Replicas 900 + 200 = 1100 vs 1000 ⇒ d 1/11, W = 1000 (capped).
    const r = direct(11_000, 9 / 11, { readReplicas: 1 });
    expect(r.overall.success.reads).toBeCloseTo(10 / 11);
    expect(r.overall.success.writes).toBe(1);
    expect(r.overall.latencyMs.writes).toBeCloseTo(13.5);
    expect(r.overall.latencyMs.reads).toBeCloseTo(910.1818, 3); // 1 + (10/11) × 1000 + (1/11) × 1
    expect(r.nodes.client!.latency.unreliable).toEqual({ reads: true, writes: false });
    // Replication dropped: 200 × 1/11 = 18.18 writes/s.
    expect(r.warnings).toMatchObject([{ code: "REPLICATION_PRESSURE", severity: "warning", nodeIds: ["db"] }]);
    expect(r.warnings[0]!.message).toContain("18.2 writes/s");
    expect(r.status).toBe("ok");
  });

  it("R = 0: results as before, plus pools.primary with its latency", () => {
    const r = direct(10_000, 0.8, { readReplicas: 0 });
    const db = r.nodes.db!;
    expect(db.pools!.replicas).toBeNull();
    expect(db.pools!.primary.meanMs).toBe(db.latency.meanMs);
    expect(db.latency.endToEndMs.reads).toBe(db.latency.endToEndMs.writes);
  });
});

