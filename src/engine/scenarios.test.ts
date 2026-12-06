import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Carries, Edge, Model, ModelNode, Result } from "./types";

// End-to-end golden scenarios through analyze(). Hand-calculated from the PROVISIONAL registry:
// lb M = 10,000 rps/instance, 1 ms;  api M = 500 rps/instance, 5 ms;  sql M = 1,000 / L = 2,000 ops/s, 10 ms;
// cache M = 50,000 ops/s, 0.5 ms;  queue M = 10,000 msg/s, 5 ms;  worker S = 50 jobs/s, 50 ms;
// nosql L = 8,000 ops/s per instance, 5 ms;  dns: unlimited, W 0, free hop in.
// D20 prices (USD/month per instance): lb M 40, api M 100, sql L 400.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const e = (source: string, target: string, carries: Carries = "both"): Edge => ({ id: `${source}->${target}`, source, target, ratio: 1, carries });
const api = (id: string, instances: number): ModelNode => ({ id, type: "api", params: { instances, size: "M" } });

/** Classic 3-tier: client → LB → 3 APIs → one SQL DB. 30,000 users × 6 rpm = 3,000 rps (2,400 r / 600 w). */
function threeTier(apiInstances: number, readReplicas = 0): Model {
  return {
    settings: { totalUsers: 30_000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      { id: "lb", type: "lb", params: { instances: 1, size: "M" } },
      api("api1", apiInstances),
      api("api2", apiInstances),
      api("api3", apiInstances),
      { id: "db", type: "sql", params: { size: "L", readReplicas, replicationCost: 1 } },
    ],
    edges: [e("client", "lb"), e("lb", "api1"), e("lb", "api2"), e("lb", "api3"), e("api1", "db"), e("api2", "db"), e("api3", "db")],
  };
}

describe("scenario: classic 3-tier", () => {
  it("APIs undersized (1 instance each): APIs are the bottleneck, half the requests fail", () => {
    const r = ok(analyze(threeTier(1)));
    // LB: 3000 / 10000 ⇒ ρ 0.3, W = 1/0.7 = 1.4286. Each API: 1000 offered vs 500 ⇒ d 0.5, saturated, W = 500.
    // DB receives 3 × 500 = 1500 of 2000 ⇒ ρ 0.75, W = 40.
    expect(r.nodes.lb!.utilization).toBeCloseTo(0.3);
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(2);
    expect(r.nodes.db!.utilization).toBeCloseTo(0.75);
    // Success: api 0.5 × db 1 ⇒ 0.5; LB averages three 0.5s ⇒ 0.5.
    expect(r.overall.successCombined).toBeCloseTo(0.5);
    // L_api = 500 + 1 + 40 = 541;  L'_api = 0.5·541 + 0.5·1 = 271
    // L_lb = 1.4286 + ⅓·3·(1 + 271) = 273.4286;  client = 1 + 273.4286
    expect(r.overall.latencyCombinedMs).toBeCloseTo(274.4286, 3);
    expect(r.overall.unreliable).toBe(true);
  });

  it("D20 cost: $740/month as drawn; following every recommendation adds $1,800", () => {
    const r = ok(analyze(threeTier(1)));
    // lb 40 + 3 APIs × 100 + db L (R = 0) 400 = 740.
    expect(r.cost.monthlyUsd).toBe(740);
    // Each API: potential 1,000 rps ⇒ ⌈1000 / 350⌉ = 3 instances ⇒ +2 × 100.
    expect(r.nodes.api1!.recommendation).toMatchObject({ needed: 3, monthlyCostDeltaUsd: 200 });
    // DB: 2,400 r + 600 w fits no size (L × 0.7 = 1,400) ⇒ L + ⌈2400 / (1400 − 600)⌉ = 3 replicas ⇒ 4 × 400 − 400.
    expect(r.nodes.db!.recommendation).toMatchObject({ replicas: { needed: 3 }, monthlyCostDeltaUsd: 1200 });
    // LB: ⌈3000 / 7000⌉ = 1 ⇒ nothing to change.
    expect(r.nodes.lb!.recommendation).toBeUndefined();
  });

  it("APIs scaled to 3 instances: the bottleneck moves to the database", () => {
    const r = ok(analyze(threeTier(3)));
    // Each API: 1000 vs 1500 ⇒ ρ 0.667, W = 15, no drops. DB: 3000 vs 2000 ⇒ d = 1/3, saturated, W = 1000.
    expect(r.nodes.api1!.dropFraction).toBe(0);
    expect(r.nodes.db!.offeredLoad).toBeCloseTo(1.5);
    expect(r.nodes.db!.latency.saturated).toBe(true);
    expect(r.overall.successCombined).toBeCloseTo(2 / 3);
    // L'_db = ⅔·1000 + ⅓·1 = 667;  L_api = 15 + 1 + 667 = 683
    // L_lb = 1.4286 + (1 + 683) = 685.4286;  client = 686.4286
    expect(r.overall.latencyCombinedMs).toBeCloseTo(686.4286, 3);
  });

  it("one read replica isn't enough: it must apply all 600 writes too ⇒ replicas at 150%, REPLICATION_PRESSURE", () => {
    const r = ok(analyze(threeTier(3, 1)));
    // Primary: 600 w of 2000. Replica: 2400 r + 600 replication = 3000 vs 2000 ⇒ d = 1/3.
    expect(r.nodes.db!.pools!.primary.utilization).toBeCloseTo(0.3);
    expect(r.nodes.db!.pools!.replicas!.offeredLoad).toBeCloseTo(1.5);
    expect(r.overall.success.reads).toBeCloseTo(2 / 3);
    expect(r.overall.success.writes).toBe(1);
    expect(r.warnings).toMatchObject([{ code: "REPLICATION_PRESSURE", nodeIds: ["db"] }]);
    expect(r.warnings[0]!.message).toContain("200.0 writes/s"); // 600 × 1/3
  });

  it("three read replicas clear the bottleneck: everything succeeds", () => {
    const r = ok(analyze(threeTier(3, 3)));
    // Primary 600/2000 = 0.3 ⇒ W 14.2857. Replicas: 2400 + 3 × 600 = 4200 vs 6000 = 0.7 ⇒ W 33.33.
    expect(r.nodes.db!.pools!.replicas!.utilization).toBeCloseTo(0.7);
    expect(r.nodes.db!.offeredLoad).toBeCloseTo(0.7); // binding pool
    expect(r.overall.successCombined).toBe(1);
    expect(r.warnings).toEqual([]);
    // reads:  1 + 1.4286 (lb) + 1 + 15 (api) + 1 + 33.3333 = 52.7619
    // writes: 1 + 1.4286 + 1 + 15 + 1 + 14.2857           = 33.7143
    expect(r.overall.latencyMs.reads).toBeCloseTo(52.7619, 3);
    expect(r.overall.latencyMs.writes).toBeCloseTo(33.7143, 3);
    expect(r.overall.unreliable).toBe(false);
  });
});

describe("scenario: per-class routing", () => {
  it("LB sends reads to a read pool and writes to a write API; DBs see only their class", () => {
    const model: Model = {
      settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
        { id: "lb", type: "lb", params: { instances: 1, size: "M" } },
        api("readApi1", 1),
        api("readApi2", 1),
        api("writeApi", 1),
        { id: "db", type: "sql", params: { size: "L", readReplicas: 0, replicationCost: 1 } },
      ],
      edges: [
        e("client", "lb"),
        e("lb", "readApi1", "reads"),
        e("lb", "readApi2", "reads"),
        e("lb", "writeApi", "writes"),
        e("readApi1", "db"),
        e("readApi2", "db"),
        e("writeApi", "db"),
      ],
    };
    const r = ok(analyze(model));
    expect(r.status).toBe("ok");
    expect(r.nodes.readApi1!.offered.reads).toBeCloseTo(40);
    expect(r.nodes.readApi1!.offered.writes).toBe(0);
    expect(r.nodes.writeApi!.offered.writes).toBeCloseTo(20);
    expect(r.edges["lb->writeApi"]!.status).toEqual({ reads: "filtered", writes: "active" });
    expect(r.overall.successCombined).toBe(1);
  });

  it("dropping the write route makes the drawing invalid (D13), regardless of users", () => {
    const model = threeTier(1);
    model.edges = model.edges.map((edge) => (edge.source === "lb" ? { ...edge, carries: "reads" } : edge));
    expect(analyze(model)).toMatchObject({ status: "invalid", errors: [{ code: "LB_ROUTING_INVALID", nodeIds: ["lb"] }] });
  });
});

describe("scenario: caching (D5)", () => {
  // 10,000 users × 6 rpm = 1,000 rps (800 r / 200 w). API: 3 × 500 = 1,500 ⇒ ρ ⅔ ⇒ W = 15.
  function cached(edges: Edge[], withCache = true): Model {
    return {
      settings: { totalUsers: 10_000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
        api("api", 3),
        ...(withCache ? [{ id: "cache", type: "cache", params: { instances: 1, size: "M", hitRate: 0.9 } } as ModelNode] : []),
        { id: "db", type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } },
      ],
      edges: [e("client", "api"), ...edges],
    };
  }
  const inline = () => cached([e("api", "cache"), e("cache", "db")]);
  const cacheAside = () => cached([e("api", "cache", "reads"), e("cache", "db", "reads"), e("api", "db", "writes")]);

  it("no cache: 1,000 ops/s into a 1,000 ops/s DB ⇒ saturated, latency unreliable", () => {
    const r = ok(analyze(cached([e("api", "db")], false)));
    expect(r.nodes.db!.offeredLoad).toBeCloseTo(1);
    expect(r.nodes.db!.latency.saturated).toBe(true);
    expect(r.overall.unreliable).toBe(true);
  });

  it("inline cache: cache handles all 1,000; DB sees 80 r + 200 w = 28%", () => {
    const r = ok(analyze(inline()));
    expect(r.status).toBe("ok");
    expect(r.nodes.cache!.offered.reads).toBeCloseTo(800);
    expect(r.nodes.cache!.offered.writes).toBeCloseTo(200); // 1000 × (1 − 0.8) is 199.999… in floating point
    expect(r.nodes.db!.offered.reads).toBeCloseTo(80);
    expect(r.nodes.db!.offered.writes).toBeCloseTo(200);
    expect(r.nodes.db!.utilization).toBeCloseTo(0.28);
    // cache W = 0.5/0.98 = 0.5102; db W = 10/0.72 = 13.889
    // reads:  1 + 15 + 1 + (0.5102 + 0.1 × (1 + 13.889)) = 18.9991
    // writes: 1 + 15 + 1 + (0.5102 + 1 + 13.889)           = 32.3991
    expect(r.overall.latencyMs.reads).toBeCloseTo(18.9991, 3);
    expect(r.overall.latencyMs.writes).toBeCloseTo(32.3991, 3);
  });

  it("cache-aside: cache handles only reads (800); DB load identical to inline (280)", () => {
    const r = ok(analyze(cacheAside()));
    const dbLoad = (m: Model) => {
      const db = ok(analyze(m)).nodes.db!.offered;
      return db.reads + db.writes;
    };
    expect(r.nodes.cache!.offered).toEqual({ reads: 800, writes: 0 });
    expect(dbLoad(cacheAside())).toBeCloseTo(280);
    expect(dbLoad(cacheAside())).toBeCloseTo(dbLoad(inline()));
    expect(r.warnings).toEqual([]);
  });

  it("cache-aside: writes skip the cache hop; read (miss) latency differs only by the cache's own W", () => {
    const aside = ok(analyze(cacheAside()));
    const inl = ok(analyze(inline()));
    // writes: 1 + 15 + 1 + 13.889 = 30.8889 (vs 32.3991 inline: no cache hop, no cache W)
    expect(aside.overall.latencyMs.writes).toBeCloseTo(30.8889, 3);
    // reads: cache W = 0.5/0.984 = 0.50813 (lighter load) ⇒ 18.9970
    expect(aside.overall.latencyMs.reads).toBeCloseTo(18.997, 3);
    const cacheW = (r: AnalysisResult) => r.nodes.cache!.latency.meanMs;
    expect(inl.overall.latencyMs.reads! - aside.overall.latencyMs.reads!).toBeCloseTo(cacheW(inl) - cacheW(aside), 10);
  });

  it("drawing the direct edge as 'both' double-counts reads and says so", () => {
    const m = cached([e("api", "cache"), e("cache", "db"), e("api", "db")]);
    const r = ok(analyze(m));
    expect(r.nodes.db!.offered.reads).toBeCloseTo(880); // 800 direct + 80 misses
    expect(r.warnings.map((w) => w.code)).toEqual(["DOUBLE_COUNT_READS"]);
  });
});

/**
 * Sign-up sends a welcome email (D2, D4, D15). 3,000 users × 6 rpm = 300 rps (240 r / 60 w).
 * client → api → db (both); api → queue (writes only) → workers (S, 50 jobs/s each).
 */
function signup(workers: { id: string; instances: number }[]): Model {
  return {
    settings: { totalUsers: 3_000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      api("api", 1),
      { id: "db", type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } },
      { id: "queue", type: "queue", params: { instances: 1, size: "M" } },
      ...workers.map(({ id, instances }): ModelNode => ({ id, type: "worker", params: { instances, size: "S" } })),
    ],
    edges: [e("client", "api"), e("api", "db"), e("api", "queue", "writes"), ...workers.map((w) => e("queue", w.id))],
  };
}

describe("scenario: queue and workers (D15)", () => {
  // api: 300 / 500 ⇒ W = 5 / 0.4 = 12.5.  db: 300 / 1000 ⇒ W = 10 / 0.7 = 14.2857.
  // queue: 60 / 10,000 ⇒ W = 5 / 0.994 = 5.0302.
  // reads:  client = 1 + 12.5 + (1 + 14.2857)               = 28.7857
  // writes: client = 1 + 12.5 + (1 + 14.2857) + (1 + 5.0302) = 34.8159   (the worker is not in here)
  const READS_MS = 28.7857;
  const WRITES_MS = 34.8159;

  it("one worker can't keep up: 60 msg/s vs 50 ⇒ backlog 10 msg/s, users unaffected", () => {
    const r = ok(analyze(signup([{ id: "worker", instances: 1 }])));
    expect(r.nodes.queue!.offered.reads).toBe(0); // writes-only edge
    expect(r.nodes.queue!.offered.writes).toBeCloseTo(60); // 300 × 0.2 is 59.99… in floating point
    expect(r.nodes.worker!.offeredLoad).toBeCloseTo(1.2);
    expect(r.nodes.worker!.latency.saturated).toBe(true);
    expect(r.warnings).toMatchObject([{ code: "QUEUE_BACKLOG", nodeIds: ["worker"] }]);
    expect(r.warnings[0]!.message).toContain("10.0 msg/s");
    expect(r.status).toBe("ok");
    expect(r.overall.successCombined).toBe(1);
    expect(r.overall.unreliable).toBe(false);
    expect(r.overall.latencyMs.reads).toBeCloseTo(READS_MS, 3);
    expect(r.overall.latencyMs.writes).toBeCloseTo(WRITES_MS, 3);
  });

  it("scaling the worker to 2 instances clears the backlog; user latency doesn't move", () => {
    const r = ok(analyze(signup([{ id: "worker", instances: 2 }])));
    expect(r.nodes.worker!.utilization).toBeCloseTo(0.6);
    expect(r.warnings).toEqual([]);
    expect(r.overall.latencyMs.writes).toBeCloseTo(WRITES_MS, 3);
  });

  it("three competing workers each take ⅓ (20 msg/s), not 60 each", () => {
    const r = ok(analyze(signup(["w1", "w2", "w3"].map((id) => ({ id, instances: 1 })))));
    for (const id of ["w1", "w2", "w3"]) expect(r.nodes[id]!.offered.writes).toBeCloseTo(20);
    expect(r.warnings).toEqual([]);
  });

  it("forgetting the consumers: notice, publishing still succeeds", () => {
    const r = ok(analyze(signup([])));
    expect(r.status).toBe("incomplete");
    expect(r.notices.map((n) => n.code)).toEqual(["QUEUE_NO_CONSUMERS"]);
    expect(r.overall.successCombined).toBe(1);
    expect(r.overall.latencyMs.writes).toBeCloseTo(WRITES_MS, 3);
  });
});

/**
 * Multi-region (D7, D17, D5d). 60,000 users × 6 rpm = 6,000 rps (4,800 r / 1,200 w).
 * client → dns → lb-east / lb-west (weights) → api-east / api-west (8 × M = 4,000 each) → kv (NoSQL 2 × L = 16,000).
 */
function multiRegion(eastWeight: number, westWeight: number): Model {
  const w = (source: string, target: string, ratio: number): Edge => ({ ...e(source, target), ratio });
  return {
    settings: { totalUsers: 60_000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      { id: "dns", type: "dns", params: {} },
      { id: "lb-east", type: "lb", params: { instances: 1, size: "M" } },
      { id: "lb-west", type: "lb", params: { instances: 1, size: "M" } },
      api("api-east", 8),
      api("api-west", 8),
      { id: "kv", type: "nosql", params: { instances: 2, size: "L" } },
    ],
    edges: [
      e("client", "dns"),
      w("dns", "lb-east", eastWeight),
      w("dns", "lb-west", westWeight),
      e("lb-east", "api-east"),
      e("lb-west", "api-west"),
      e("api-east", "kv"),
      e("api-west", "kv"),
    ],
  };
}

describe("scenario: multi-region DNS (D7, D17)", () => {
  it("even weights: each region gets 3,000 rps; DNS adds nothing to latency", () => {
    const r = ok(analyze(multiRegion(1, 1)));
    // lb: 3,000 / 10,000 ⇒ W 1.4286.  api: 3,000 / 4,000 ⇒ W 20.  kv: 6,000 / 16,000 ⇒ W 8.
    expect(r.nodes["lb-east"]!.offered.reads + r.nodes["lb-east"]!.offered.writes).toBeCloseTo(3000);
    expect(r.nodes["api-west"]!.utilization).toBeCloseTo(0.75);
    expect(r.nodes.kv!.utilization).toBeCloseTo(0.375);
    expect(r.nodes.dns).toMatchObject({ offeredLoad: 0, utilization: 0 });
    expect(r.overall.successCombined).toBe(1);
    // 0 (free hop) + 0 (dns) + 1 + 1.4286 + 1 + 20 + 1 + 8 = 32.4286
    expect(r.overall.latencyCombinedMs).toBeCloseTo(32.4286, 3);
    expect(r.notices).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("uneven weights 3 : 1 overload the east region: success 0.75 × 8/9 + 0.25 = 0.9167", () => {
    const r = ok(analyze(multiRegion(3, 1)));
    // east: 4,500 offered vs 4,000 ⇒ d = 1/9.  west: 1,500, fine.
    expect(r.nodes["api-east"]!.dropFraction).toBeCloseTo(1 / 9);
    expect(r.nodes["api-west"]!.dropFraction).toBe(0);
    expect(r.overall.successCombined).toBeCloseTo(0.9167, 4);
    expect(r.overall.unreliable).toBe(true); // east is saturated
  });
});


/** Same model with the given nodes killed (D9a). */
const kill = (m: Model, ...ids: string[]): Model => ({
  ...m,
  nodes: m.nodes.map((n) => (ids.includes(n.id) && n.type !== "client" ? { ...n, killed: true } : n)),
});

describe("scenario: breaking the healthy 3-tier on purpose (D9, D18)", () => {
  // Baseline: 3 APIs × 3 instances (1,500 rps each), SQL L with 3 replicas: everything succeeds (M6).
  const healthy = () => threeTier(3, 3);

  it("kill one API: the LB reroutes, the two survivors sit exactly at capacity: no failures, but saturated", () => {
    const r = ok(analyze(kill(healthy(), "api1")));
    // 3,000 rps over api2 + api3 ⇒ 1,500 each vs 1,500 ⇒ offered load 1.0 (≥ 0.99 ⇒ saturated), d = 0.
    expect(r.nodes.api2!.offeredLoad).toBeCloseTo(1);
    expect(r.nodes.api2!.dropFraction).toBeCloseTo(0);
    expect(r.overall.successCombined).toBeCloseTo(1);
    expect(r.overall.unreliable).toBe(true); // survives, with no headroom left
    expect(r.edges["lb->api1"]!.status.reads).toBe("targetDown");
  });

  it("kill two APIs: api3 receives all 3,000 rps ⇒ d 0.5, half the requests fail", () => {
    const r = ok(analyze(kill(healthy(), "api1", "api2")));
    expect(r.nodes.api3!.offeredLoad).toBeCloseTo(2);
    expect(r.overall.successCombined).toBeCloseTo(0.5);
    // The DB is relieved: replicas see 1,200 r + 3 × 300 replication = 2,100 of 6,000.
    expect(r.nodes.db!.pools!.replicas!.utilization).toBeCloseTo(0.35);
  });

  it("kill the DB primary: every write fails, reads still succeed from replicas (possibly stale)", () => {
    const m = healthy();
    m.nodes = m.nodes.map((n) => (n.type === "sql" ? { ...n, primaryKilled: true } : n));
    const r = ok(analyze(m));
    expect(r.overall.success).toEqual({ reads: 1, writes: 0 });
    expect(r.overall.successCombined).toBeCloseTo(0.8); // 80% of requests are reads
    expect(r.warnings.map((w) => w.code)).toEqual(["STALE_READS"]);
  });

  it("restore everything: identical to the healthy baseline", () => {
    const m = kill(healthy(), "api1", "api2");
    m.nodes = m.nodes.map((n) => (n.type !== "client" ? { ...n, killed: false } : n));
    expect(analyze(m)).toEqual(analyze(healthy()));
  });
});
