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

describe("D19d SQL recommendation", () => {
  it("R = 0 sizes for reads + writes: 800 + 200 needs cap ≥ 1,429 ⇒ L", () => {
    expect(sqlRecommendation(800, 200, { size: "S", readReplicas: 0, replicationCost: 1 }, 0.7)).toEqual({
      kind: "sql",
      size: { current: "S", needed: "L" },
      replicas: { current: 0, needed: 0 },
      monthlyCostDeltaUsd: 300, // 400 − 100
    });
  });

  it("R > 0 sizes the primary for writes only: 200 w ⇒ S; replicas from the formula at S", () => {
    // replicas: ⌈800 / (350 − 200)⌉ = ⌈5.33⌉ = 6
    expect(sqlRecommendation(800, 200, { size: "M", readReplicas: 2, replicationCost: 1 }, 0.7)).toEqual({
      kind: "sql",
      size: { current: "M", needed: "S" },
      replicas: { current: 2, needed: 6 },
      monthlyCostDeltaUsd: 100, // 7 × 100 − 3 × 200
    });
  });

  it("R = 0 and no size fits ⇒ size L plus replicas: 2400 r + 600 w ⇒ ⌈2400 / (1400 − 600)⌉ = 3", () => {
    expect(sqlRecommendation(2400, 600, { size: "M", readReplicas: 0, replicationCost: 1 }, 0.7)).toEqual({
      kind: "sql",
      size: { current: "M", needed: "L" },
      replicas: { current: 0, needed: 3 },
      monthlyCostDeltaUsd: 1400, // 4 × 400 − 200
    });
  });

  it("R > 0 and writes exceed the largest primary ⇒ size null (write sharding); replicas at L", () => {
    // 1,500 writes > L × 0.7 = 1,400. Replicas at L: 1,400 − 1,500 < 0 ⇒ null.
    expect(sqlRecommendation(500, 1500, { size: "L", readReplicas: 2, replicationCost: 1 }, 0.7)).toEqual({
      kind: "sql",
      size: { current: "L", needed: null },
      replicas: { current: 2, needed: null },
      monthlyCostDeltaUsd: null, // no design fixes it (D20e)
    });
  });

  it("size fits but replicas can't keep up (replicationCost 2) ⇒ delta null", () => {
    // 300 w: S (350) fits. Replicas at S: 350 − 300 × 2 < 0 ⇒ null.
    expect(sqlRecommendation(100, 300, { size: "M", readReplicas: 1, replicationCost: 2 }, 0.7)).toEqual({
      kind: "sql",
      size: { current: "M", needed: "S" },
      replicas: { current: 1, needed: null },
      monthlyCostDeltaUsd: null,
    });
  });

  it("nothing would change ⇒ no recommendation", () => {
    // 500 w: M (700) fits, S (350) doesn't. Replicas at M: ⌈200 / (700 − 500)⌉ = 1.
    expect(sqlRecommendation(200, 500, { size: "M", readReplicas: 1, replicationCost: 1 }, 0.7)).toBeNull();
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
