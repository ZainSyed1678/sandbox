import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Carries, Edge, Model, ModelNode, Result } from "./types";

// D22: Phase 1b components. Hand-calculated from the PROVISIONAL registry (D22c):
// cdn M = 100,000 req/s per instance, 1 ms, $100;  gateway S = 2,500 / M = 5,000 req/s, 2 ms, $30 / $60;
// objectStorage S = 20,000 req/s, 20 ms, $20;  api L = 1,000 req/s, 5 ms, $200.
// Queueing wait W = base ÷ (1 − ρ) (D4); every edge adds hopMs = 1.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const e = (source: string, target: string, carries: Carries = "both"): Edge => ({ id: `${source}->${target}`, source, target, ratio: 1, carries });
const client = (readRatio: number): ModelNode => ({ id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio } });

describe("D22: CDN in front of object storage", () => {
  // 100,000 users × 6 rpm = 10,000 req/s, all reads. CDN hit rate 0.9 ⇒ 1,000 misses reach storage.
  function cdnModel(readRatio = 1, front: "cdn" | "cache" = "cdn"): Model {
    return {
      settings: { totalUsers: 100_000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        client(readRatio),
        { id: "edge", type: front, params: { instances: 1, size: "M", hitRate: 0.9 } } as ModelNode,
        { id: "store", type: "objectStorage", params: { instances: 1, size: "S" } },
      ],
      edges: [e("client", "edge"), e("edge", "store")],
    };
  }

  it("the CDN serves the hits; only misses reach storage", () => {
    const r = ok(analyze(cdnModel()));
    expect(r.status).toBe("ok");
    expect(r.nodes.edge!.offered.reads).toBeCloseTo(10_000);
    expect(r.nodes.edge!.offeredLoad).toBeCloseTo(0.1); // 10,000 ÷ 100,000
    expect(r.nodes.store!.offered.reads).toBeCloseTo(1_000); // 10,000 × (1 − 0.9)
    expect(r.nodes.store!.offeredLoad).toBeCloseTo(0.05); // 1,000 ÷ 20,000
    expect(r.overall.success.reads).toBeCloseTo(1);
  });

  it("read latency: 1 + 1/0.9 + 0.1 × (1 + 20/0.95) = 4.31637 ms", () => {
    const r = ok(analyze(cdnModel()));
    expect(r.nodes.edge!.latency.meanMs).toBeCloseTo(1.11111, 4); // 1 ÷ (1 − 0.1)
    expect(r.nodes.store!.latency.meanMs).toBeCloseTo(21.05263, 4); // 20 ÷ (1 − 0.05)
    expect(r.overall.latencyMs.reads).toBeCloseTo(4.31637, 4);
  });

  it("cost: CDN M $100 + object storage S $20 = $120/month; no recommendations", () => {
    const r = ok(analyze(cdnModel()));
    expect(r.nodes.edge!.monthlyCostUsd).toBe(100);
    expect(r.nodes.store!.monthlyCostUsd).toBe(20);
    expect(r.cost.monthlyUsd).toBe(120);
    expect(r.nodes.edge!.recommendation).toBeUndefined(); // ⌈10,000 ÷ 70,000⌉ = 1
    expect(r.nodes.store!.recommendation).toBeUndefined(); // ⌈1,000 ÷ 14,000⌉ = 1
  });

  it("only the CDN is a single point of failure: losing storage still leaves the 90% of hits", () => {
    const r = ok(analyze(cdnModel()));
    expect(r.spofs.map((s) => s.nodeId)).toEqual(["edge"]);
  });

  it("writes pass through the CDN (hit rate is reads only), exactly like a Cache", () => {
    // readRatio 0.8: 8,000 r + 2,000 w. Storage gets 800 misses + all 2,000 writes.
    const cdn = ok(analyze(cdnModel(0.8, "cdn")));
    const cache = ok(analyze(cdnModel(0.8, "cache")));
    expect(cdn.nodes.store!.offered.reads).toBeCloseTo(800);
    expect(cdn.nodes.store!.offered.writes).toBeCloseTo(2_000);
    expect(cdn.nodes.store!.offered).toEqual(cache.nodes.store!.offered);
    expect(cdn.nodes.edge!.offered).toEqual(cache.nodes.edge!.offered);
  });

  it("a CDN with no origin gets the cache notice", () => {
    const m = cdnModel();
    const r = ok(analyze({ ...m, edges: [e("client", "edge")] }));
    expect(r.notices.map((n) => n.code)).toContain("CACHE_NO_ORIGIN");
  });
});

describe("D22: API gateway", () => {
  // 30,000 users × 6 rpm = 3,000 req/s (2,400 r / 600 w). API: 4 × L = 4,000 req/s.
  function gatewayModel(size: "S" | "M"): Model {
    return {
      settings: { totalUsers: 30_000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        client(0.8),
        { id: "gw", type: "gateway", params: { instances: 1, size } },
        { id: "api", type: "api", params: { instances: 4, size: "L" } },
      ],
      edges: [e("client", "gw"), e("gw", "api")],
    };
  }

  it("an undersized gateway (S, 2,500 req/s) is the bottleneck: 1 in 6 requests dropped", () => {
    const r = ok(analyze(gatewayModel("S")));
    expect(r.nodes.gw!.offeredLoad).toBeCloseTo(1.2); // 3,000 ÷ 2,500
    expect(r.nodes.gw!.dropFraction).toBeCloseTo(1 / 6); // 1 − 2,500 ÷ 3,000
    expect(r.overall.successCombined).toBeCloseTo(5 / 6);
    expect(r.bottlenecks.current).toEqual({ nodeId: "gw", pool: null, offeredLoad: expect.closeTo(1.2) });
  });

  it("recommendation: ⌈3,000 ÷ (2,500 × 0.7)⌉ = 2 instances, +$30/month", () => {
    const r = ok(analyze(gatewayModel("S")));
    expect(r.nodes.gw!.recommendation).toEqual({ kind: "instances", current: 1, needed: 2, scaleDown: false, monthlyCostDeltaUsd: 30 });
    expect(r.cost.monthlyUsd).toBe(830); // gateway S $30 + 4 × API L $200
  });

  it("a medium gateway (5,000 req/s) is a plain hop: 1 + 2/0.4 + 1 + 5/0.25 = 27 ms", () => {
    const r = ok(analyze(gatewayModel("M")));
    expect(r.nodes.gw!.offeredLoad).toBeCloseTo(0.6);
    expect(r.nodes.gw!.latency.meanMs).toBeCloseTo(5); // 2 ÷ (1 − 0.6)
    expect(r.nodes.api!.latency.meanMs).toBeCloseTo(20); // 5 ÷ (1 − 0.75)
    expect(r.overall.latencyMs.reads).toBeCloseTo(27);
    expect(r.overall.latencyMs.writes).toBeCloseTo(27);
    expect(r.nodes.gw!.recommendation).toBeUndefined(); // ⌈3,000 ÷ 3,500⌉ = 1
  });
});

describe("D22: object storage is a leaf", () => {
  it("an edge out of object storage is invalid (EDGE_OUT_OF_STORE)", () => {
    const r = analyze({
      settings: { totalUsers: 1_000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        client(1),
        { id: "store", type: "objectStorage", params: { instances: 1, size: "S" } },
        { id: "api", type: "api", params: { instances: 1, size: "M" } },
      ],
      edges: [e("client", "store"), e("store", "api")],
    });
    expect(r.status).toBe("invalid");
    if (r.status !== "invalid") return;
    expect(r.errors.map((x) => [x.code, x.edgeIds])).toEqual([["EDGE_OUT_OF_STORE", ["store->api"]]]);
  });
});

describe("D40c: search index", () => {
  // 3,000 users × 6 rpm = 300 a second, 14 in 15 of them reads ⇒ 280 searches and 20 index updates.
  const run = (instances: number, extra: Partial<Extract<ModelNode, { type: "search" }>> = {}) =>
    ok(analyze({ settings: { totalUsers: 3000, hopMs: 1, fastFailMs: 1 }, nodes: [client(14 / 15), { id: "search1", type: "search", params: { instances, size: "M" }, ...extra }], edges: [e("client", "search1")] }));

  it("1 × M: 300 ÷ 400 = 75%, W = 10 ÷ 0.25 = 40 ms, $160", () => {
    const r = run(1);
    const n = r.nodes.search1!;
    expect(n.offered.reads).toBeCloseTo(280);
    expect(n.offered.writes).toBeCloseTo(20);
    expect(n.offeredLoad).toBeCloseTo(0.75);
    expect(n.latency.meanMs).toBeCloseTo(40);
    expect(n.pools).toBeUndefined();
    expect(r.cost.monthlyUsd).toBe(160);
  });

  it("2 × M share the load evenly: 37.5%, 16 ms, $320", () => {
    const r = run(2);
    expect(r.nodes.search1!.offeredLoad).toBeCloseTo(0.375);
    expect(r.nodes.search1!.latency.meanMs).toBeCloseTo(16);
    expect(r.cost.monthlyUsd).toBe(320);
  });

  it("at 75% it gets the usual advice: 300 ÷ (400 × 0.7) ⇒ 2 instances, +$160", () => {
    expect(run(1).nodes.search1!.recommendation).toEqual({ kind: "instances", current: 1, needed: 2, scaleDown: false, monthlyCostDeltaUsd: 160 });
  });

  it("is the bottleneck and a single point of failure, and fails everything when down", () => {
    const r = run(1);
    expect(r.bottlenecks.current!.nodeId).toBe("search1");
    expect(r.spofs.map((s) => s.nodeId)).toEqual(["search1"]);
    expect(run(1, { killed: true }).overall.successCombined).toBe(0);
  });
});
