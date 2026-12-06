import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Carries, Edge, Model, ModelNode, Result } from "./types";

// End-to-end golden scenarios through analyze(). Hand-calculated from the PROVISIONAL registry:
// lb M = 10,000 rps/instance, 1 ms;  api M = 500 rps/instance, 5 ms;  sql L = 2,000 ops/s, 10 ms.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const e = (source: string, target: string, carries: Carries = "both"): Edge => ({ id: `${source}->${target}`, source, target, ratio: 1, carries });
const api = (id: string, instances: number): ModelNode => ({ id, type: "api", params: { instances, size: "M" } });

/** Classic 3-tier: client → LB → 3 APIs → one SQL DB. 30,000 users × 6 rpm = 3,000 rps (2,400 r / 600 w). */
function threeTier(apiInstances: number): Model {
  return {
    settings: { totalUsers: 30_000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      { id: "lb", type: "lb", params: { instances: 1, size: "M" } },
      api("api1", apiInstances),
      api("api2", apiInstances),
      api("api3", apiInstances),
      { id: "db", type: "sql", params: { size: "L" } },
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
        { id: "db", type: "sql", params: { size: "L" } },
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
