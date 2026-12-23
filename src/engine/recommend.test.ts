import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { instancesNeeded, replicasNeeded, sqlRecommendation } from "./recommend";
import type { AnalysisResult, Result } from "./types";

// D10d / D19d. Registry: api M = 500 rps/instance; sql S = 500, M = 1,000, L = 2,000 ops/s.
// D20 prices (USD/month): api M 100; sql S 100, M 200, L 400 per instance.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}

describe("D10d formulas", () => {
  it("instances: D = 1000, cap 300, τ 0.7 ⇒ ⌈1000 / 210⌉ = 5", () => {
    expect(instancesNeeded(1000, 300, 0.7)).toBe(5);
  });

  it("instances: never below 1", () => {
    expect(instancesNeeded(1, 300, 0.7)).toBe(1);
  });

  it("replicas: reads 2000, D_w 200, cap 1000, τ 0.7, cost 1 ⇒ ⌈2000 / (700 − 200)⌉ = 4", () => {
    expect(replicasNeeded(2000, 200, 1, 1000, 0.7)).toBe(4);
  });

  it("replicas: D_w 800 > τ·cap 700 ⇒ null (replicas can't keep up with replication)", () => {
    expect(replicasNeeded(2000, 800, 1, 1000, 0.7)).toBeNull();
  });
});

describe("D21 SQL recommendation: cheapest design that meets τ", () => {
  // τ = 0.7 ⇒ τ·cap: S 350, M 700, L 1,400. Cost (1 + R) × price: S 100, M 200, L 400.
  const db = (size: "S" | "M" | "L", readReplicas: number, replicationCost = 1) => ({ size, readReplicas, replicationCost });

  it("over target, R = 0: 800 r + 200 w on S ⇒ L alone is cheapest ($400 vs M + 2 $600, S + 6 $700)", () => {
    expect(sqlRecommendation(800, 200, db("S", 0), 0.7)).toEqual({
      kind: "sql",
      size: { current: "S", needed: "L" },
      replicas: { current: 0, needed: 0 },
      monthlyCostDeltaUsd: 300, // 400 − 100
    });
  });

  it("over target, nothing fits alone: 2,400 r + 600 w on M ⇒ L + ⌈2400 / (1400 − 600)⌉ = 3 ($1,600 vs M + 24 $5,000)", () => {
    expect(sqlRecommendation(2400, 600, db("M", 0), 0.7)).toEqual({
      kind: "sql",
      size: { current: "M", needed: "L" },
      replicas: { current: 0, needed: 3 },
      monthlyCostDeltaUsd: 1400, // 4 × 400 − 200
    });
  });

  it("cheapest beats smallest: 2,400 r + 600 w on M + 1 ⇒ L + 3, not D19d's M + 24", () => {
    // Current M + 1: 2400 / 1 + 600 = 3,000 > 700 ⇒ over target. M + 24 costs $5,000; L + 3 costs $1,600.
    expect(sqlRecommendation(2400, 600, db("M", 1), 0.7)).toEqual({
      kind: "sql",
      size: { current: "M", needed: "L" },
      replicas: { current: 1, needed: 3 },
      monthlyCostDeltaUsd: 1200, // 1,600 − 2 × 200
    });
  });

  it("within target ⇒ no recommendation, even though L alone would be cheaper: 800 r + 200 w on M + 2", () => {
    // Primary 200 ≤ 700; each replica 800 / 2 + 200 = 600 ≤ 700.
    expect(sqlRecommendation(800, 200, db("M", 2), 0.7)).toBeNull();
  });

  it("within target at the boundary ⇒ no recommendation: the scaled 3-tier, L + 3 with 2,400 r + 600 w", () => {
    // Each replica 2400 / 3 + 600 = 1,400 = τ·cap. (D19d suggested M + 24, +$3,400.)
    expect(sqlRecommendation(2400, 600, db("L", 3), 0.7)).toBeNull();
  });

  it("within target with R = 0 ⇒ no recommendation: 200 r + 500 w on M + 1", () => {
    // Primary 500 ≤ 700; replica 200 + 500 = 700 ≤ 700.
    expect(sqlRecommendation(200, 500, db("M", 1), 0.7)).toBeNull();
  });

  it("tie on cost ⇒ fewer instances: S + 1 and M alone both cost $200; M alone wins", () => {
    // 200 r + 200 w, replicationCost 0.5, current S alone: 400 > 350 ⇒ over.
    // S + 1: ⌈200 / (350 − 100)⌉ = 1 ⇒ $200, 2 instances. M alone: 400 ≤ 700 ⇒ $200, 1 instance.
    expect(sqlRecommendation(200, 200, db("S", 0, 0.5), 0.7)).toEqual({
      kind: "sql",
      size: { current: "S", needed: "M" },
      replicas: { current: 0, needed: 0 },
      monthlyCostDeltaUsd: 100,
    });
  });

  it("writes exceed L ⇒ shards (D40g; before that, no fix): 2,000 ≤ 0.7 × 2 × 2,000 ⇒ 2 shards, no replicas", () => {
    // 1,500 w > 1,400.
    expect(sqlRecommendation(500, 1500, db("L", 2), 0.7)).toEqual({
      kind: "sql",
      size: { current: "L", needed: "L" },
      replicas: { current: 2, needed: 0 },
      shards: { current: 1, needed: 2 },
      monthlyCostDeltaUsd: -400, // 2 × 400 − 3 × 400
    });
  });

  it("writes fit but replication leaves no room ⇒ size L, replicas null, delta null", () => {
    // replicationCost 2: 1,000 r + 800 w. L alone 1,800 > 1,400; L room 1,400 − 1,600 < 0; M and S can't take 800 w.
    expect(sqlRecommendation(1000, 800, db("M", 0, 2), 0.7)).toEqual({
      kind: "sql",
      size: { current: "M", needed: "L" },
      replicas: { current: 0, needed: null },
      monthlyCostDeltaUsd: null,
    });
  });
});

describe("D10d/D19d recommendations in the result", () => {
  const edge = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1 });
  /** users / 10 rps → api (instances × M = 500) → db. */
  const model = (totalUsers: number, instances: number, db: object, targetUtilization?: number) => ({
    settings: { totalUsers, hopMs: 1, fastFailMs: 1, ...(targetUtilization === undefined ? {} : { targetUtilization }) },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      { id: "api", type: "api", params: { instances, size: "M" } },
      { id: "db", type: "sql", ...db },
    ],
    edges: [edge("client", "api"), edge("api", "db")],
  });
  const bigDb = { params: { size: "L", readReplicas: 0 } };

  it("API: 1,000 rps on 1 × 500 ⇒ ⌈1000 / 350⌉ = 3 instances", () => {
    expect(ok(analyze(model(10_000, 1, bigDb))).nodes.api!.recommendation).toEqual({ kind: "instances", current: 1, needed: 3, scaleDown: false, monthlyCostDeltaUsd: 200 }); // +2 × 100
  });

  it("scale-down: 6 instances where 2 are needed ⇒ a capacity recommendation (scaleDown)", () => {
    // 500 rps / 350 ⇒ 2.
    expect(ok(analyze(model(5_000, 6, bigDb))).nodes.api!.recommendation).toEqual({ kind: "instances", current: 6, needed: 2, scaleDown: true, monthlyCostDeltaUsd: -400 }); // −4 × 100
  });

  it("τ override changes the recommendation: τ = 0.5 ⇒ ⌈1000 / 250⌉ = 4", () => {
    expect(ok(analyze(model(10_000, 1, bigDb, 0.5))).nodes.api!.recommendation).toMatchObject({ needed: 4 });
  });

  it("τ must be in (0, 1]", () => {
    expect(analyze(model(10_000, 1, bigDb, 0)).status).toBe("invalid");
    expect(analyze(model(10_000, 1, bigDb, 1.5)).status).toBe("invalid");
  });

  it("no demand ⇒ no recommendations at all; client never gets one", () => {
    const r = ok(analyze(model(0, 3, bigDb)));
    expect(Object.values(r.nodes).filter((n) => n.recommendation)).toEqual([]);
  });

  it("replica sizing uses unconstrained writes even when the primary drops writes", () => {
    // 1,000 rps: 200 r / 800 w → db S (500) with R = 1. The primary accepts only 500 writes today.
    // Unconstrained D_w = 800 ⇒ needs L (M × 0.7 = 700 < 800). Using today's 500 would wrongly say M.
    const m = model(10_000, 4, { params: { size: "S", readReplicas: 1 } });
    m.nodes[0] = { ...m.nodes[0]!, params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.2 } } as never;
    expect(ok(analyze(m)).nodes.db!.recommendation).toMatchObject({ kind: "sql", size: { current: "S", needed: "L" } });
  });
});
