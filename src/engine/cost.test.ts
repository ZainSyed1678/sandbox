import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { nodeCost } from "./cost";
import type { AnalysisResult, ModelNode, Result } from "./types";

// D20 cost model. Provisional prices (USD/month per instance):
// api/worker 50/100/200, lb 20/40/80, queue 30/60/120, cache 40/80/160, sql 100/200/400, nosql 80/160/320; dns 5 flat; client 0.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const edge = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1 });

/** client → lb (M ×1) → api (M ×3) → db (sql M, R = 2). Extra fields are merged into each node. */
function golden(extra: { api?: object; db?: object } = {}) {
  return {
    settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      { id: "lb", type: "lb", params: { instances: 1, size: "M" } },
      { id: "api", type: "api", params: { instances: 3, size: "M" }, ...extra.api },
      { id: "db", type: "sql", params: { size: "M", readReplicas: 2 }, ...extra.db },
    ],
    edges: [edge("client", "lb"), edge("lb", "api"), edge("api", "db")],
  };
}

describe("D20b per-node cost", () => {
  it.each([
    ["api", 50, 100, 200],
    ["worker", 50, 100, 200],
    ["lb", 20, 40, 80],
    ["queue", 30, 60, 120],
    ["cache", 40, 80, 160],
    ["nosql", 80, 160, 320],
    ["search", 80, 160, 320],
  ] as const)("%s: one instance costs the size's price (S %d, M %d, L %d)", (type, s, m, l) => {
    const at = (size: "S" | "M" | "L") => nodeCost({ id: "n", type, params: { instances: 1, size } } as ModelNode);
    expect([at("S"), at("M"), at("L")]).toEqual([s, m, l]);
  });

  it("instances multiply the price: api L ×4 = 4 × 200 = 800", () => {
    expect(nodeCost({ id: "n", type: "api", params: { instances: 4, size: "L" } } as ModelNode)).toBe(800);
  });

  it("sql: (1 + R) × price; replicas share the primary's size", () => {
    const sql = (size: "S" | "M" | "L", readReplicas: number) =>
      nodeCost({ id: "n", type: "sql", params: { size, readReplicas, replicationCost: 1 } } as ModelNode);
    expect(sql("S", 0)).toBe(100);
    expect(sql("L", 0)).toBe(400);
    expect(sql("M", 3)).toBe(800); // 4 × 200
  });

  it("dns is a flat 5; client is free", () => {
    expect(nodeCost({ id: "n", type: "dns", params: {} } as ModelNode)).toBe(5);
    expect(nodeCost({ id: "n", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } } as ModelNode)).toBe(0);
  });
});

describe("D20e cost outputs", () => {
  it("golden: lb $40 + api $300 + sql (R = 2) $600 = $940/month", () => {
    const r = ok(analyze(golden()));
    expect(r.nodes.client!.monthlyCostUsd).toBe(0);
    expect(r.nodes.lb!.monthlyCostUsd).toBe(40);
    expect(r.nodes.api!.monthlyCostUsd).toBe(300);
    expect(r.nodes.db!.monthlyCostUsd).toBe(600);
    expect(r.cost).toEqual({ monthlyUsd: 940 });
  });
});

describe("D20d failures and status", () => {
  it("D9: a killed node still costs the same", () => {
    const r = ok(analyze(golden({ api: { killed: true } })));
    expect(r.nodes.api!.status).toBe("down");
    expect(r.nodes.api!.monthlyCostUsd).toBe(300);
    expect(r.cost.monthlyUsd).toBe(940);
  });

  it("D18a: a killed SQL primary still costs the whole node", () => {
    const r = ok(analyze(golden({ db: { params: { size: "M", readReplicas: 2 }, primaryKilled: true } })));
    expect(r.nodes.db!.pools!.primary.status).toBe("down");
    expect(r.nodes.db!.monthlyCostUsd).toBe(600);
    expect(r.cost.monthlyUsd).toBe(940);
  });

  it("an incomplete result still reports cost (DNS with no targets)", () => {
    const model = golden();
    model.nodes.push({ id: "dns", type: "dns", params: {} } as never);
    const r = ok(analyze(model));
    expect(r.status).toBe("incomplete");
    expect(r.nodes.dns!.monthlyCostUsd).toBe(5);
    expect(r.cost.monthlyUsd).toBe(945);
  });
});
