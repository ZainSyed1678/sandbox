// D40b, j: capacity, latency and price calculated from each part's assumptions. Hand-calculated.
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../templates";
import { analyze } from "./analyze";
import { changedAssumptions, figures, type SizedType } from "./figures";
import type { AnalysisResult, Model, ModelNode } from "./types";

const monolith = (users: number, assumptions?: Record<string, number>, instances = 1) => {
  const { model } = structuredClone(TEMPLATES.find((t) => t.id === "monolith")!.document) as { model: Model };
  const nodes = model.nodes.map((n) => (n.id === "api1" ? { ...n, params: { ...n.params, instances, ...(assumptions && { assumptions }) } } : n));
  return { ...model, settings: { ...model.settings, totalUsers: users }, nodes };
};
const ok = (input: unknown): AnalysisResult => {
  const r = analyze(input);
  if (r.status !== "ok") throw new Error(JSON.stringify(r));
  return r;
};

describe("the defaults reproduce the table they replace (D8, D20a), plus the new parts (D40b)", () => {
  // Per instance: capacity S/M/L, latency, price S/M/L.
  it.each<[SizedType, number[], number, number[]]>([
    ["api", [250, 500, 1000], 5, [50, 100, 200]],
    ["lb", [5000, 10000, 20000], 1, [20, 40, 80]],
    ["queue", [5000, 10000, 20000], 5, [30, 60, 120]],
    ["worker", [50, 100, 200], 50, [50, 100, 200]],
    ["cache", [25000, 50000, 100000], 0.5, [40, 80, 160]],
    ["sql", [500, 1000, 2000], 10, [100, 200, 400]],
    ["nosql", [2000, 4000, 8000], 5, [80, 160, 320]],
    ["search", [200, 400, 800], 10, [80, 160, 320]],
    ["topic", [5000, 10000, 20000], 5, [30, 60, 120]],
    ["cdn", [50000, 100000, 200000], 1, [50, 100, 200]],
    ["gateway", [2500, 5000, 10000], 2, [30, 60, 120]],
    ["objectStorage", [20000, 40000, 80000], 20, [20, 40, 80]],
  ])("%s", (type, capacity, latencyMs, monthlyUsd) => {
    const at = (["S", "M", "L"] as const).map((size) => figures(type, size));
    // toBe, not toBeCloseTo: a rounding error would change saved designs' results.
    at.forEach((f, i) => {
      expect(f.capacity).toBe(capacity[i]);
      expect(f.latencyMs).toBe(latencyMs);
      expect(f.monthlyUsd).toBe(monthlyUsd[i]);
    });
  });
});

describe("changed assumptions (D40b)", () => {
  it("cores ÷ work: 8 ms of work halves an API server; the rest keeps its defaults", () => {
    expect(figures("api", "M", { workMs: 8 })).toEqual({ capacity: 250, latencyMs: 9, monthlyUsd: 100 });
  });

  it("a rented part: units × the provider's limit", () => {
    expect(figures("queue", "L", { limitPerUnit: 300, latencyMs: 12, pricePerUnit: 7 })).toEqual({ capacity: 1200, latencyMs: 12, monthlyUsd: 28 });
  });

  it("names only the inputs that differ from the defaults", () => {
    const api = (assumptions?: object) => ({ id: "api1", type: "api", params: { instances: 1, size: "M", ...(assumptions && { assumptions }) } }) as ModelNode;
    expect(changedAssumptions(api())).toEqual([]);
    expect(changedAssumptions(api({ workMs: 4 }))).toEqual([]);
    expect(changedAssumptions(api({ workMs: 8, pricePerUnit: 0 }))).toEqual(["workMs", "pricePerUnit"]);
    expect(changedAssumptions({ id: "dns1", type: "dns", params: {} })).toEqual([]);
  });

  it("Monolith at 6,000 users, api1 at 8 ms: capacity 250, load 240%, 250 of 600 succeed, db1 25%, cost unchanged", () => {
    const r = ok(monolith(6000, { workMs: 8 }));
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(2.4, 10);
    expect(r.overall.successCombined).toBeCloseTo(250 / 600, 10);
    expect(r.nodes.db1!.offeredLoad).toBeCloseTo(0.25, 10);
    expect(r.cost.monthlyUsd).toBe(300);
  });

  it("the same at 2,000 users: 1 + 9 ÷ 0.2 + 1 + 10 ÷ 0.8 = 59.5 ms, against 22.83 ms with the defaults", () => {
    const slow = ok(monolith(2000, { workMs: 8 }));
    expect(slow.nodes.api1!.offeredLoad).toBeCloseTo(0.8, 10);
    expect(slow.overall.latencyCombinedMs).toBeCloseTo(59.5, 6);
    expect(ok(monolith(2000)).overall.latencyCombinedMs).toBeCloseTo(1 + 5 / 0.6 + 1 + 12.5, 6);
  });

  it("a price of $80 a core: api1 $160, the design $360", () => {
    const r = ok(monolith(6000, { pricePerUnit: 80 }));
    expect(r.nodes.api1!.monthlyCostUsd).toBe(160);
    expect(r.cost.monthlyUsd).toBe(360);
  });

  it("the recommendation uses them: 600 ÷ (250 × 0.7) ⇒ 4 instances, 3 more at $160 each", () => {
    expect(ok(monolith(6000, { workMs: 8, pricePerUnit: 80 })).nodes.api1!.recommendation).toEqual({ kind: "instances", current: 1, needed: 4, scaleDown: false, monthlyCostDeltaUsd: 480 });
  });

  it("SQL too: 4 ms of work halves the database, so 1,000 a second needs a large one plus a replica", () => {
    // M now holds 1000 × 2 ÷ 4 = 500. At τ: S 175, M 350, L 700. 800 reads + 200 writes = 1,000.
    // M: ⌈800 ÷ (350 − 200)⌉ = 6 ⇒ 7 × $200 = $1,400. L: ⌈800 ÷ (700 − 200)⌉ = 2 ⇒ 3 × $400 = $1,200, the cheapest. Now $200 ⇒ +$1,000.
    const m = monolith(10000, undefined, 3);
    const nodes = m.nodes.map((n) => (n.id === "db1" ? { ...n, params: { ...n.params, assumptions: { workMs: 4 } } } : n));
    expect(ok({ ...m, nodes }).nodes.db1!.recommendation).toEqual({
      kind: "sql", size: { current: "M", needed: "L" }, replicas: { current: 0, needed: 2 }, monthlyCostDeltaUsd: 1000,
    });
  });
});

describe("validation", () => {
  const codes = (assumptions: unknown) => {
    const r = analyze(monolith(6000, assumptions as Record<string, number>));
    return r.status === "invalid" ? r.errors.map((e) => [e.code, e.nodeIds]) : [];
  };
  it.each([[{ workMs: 0 }], [{ workMs: -1 }], [{ waitMs: -1 }], [{ pricePerUnit: -1 }], [{ workMs: "4" }], [{ workMs: NaN }]])("%j ⇒ INVALID_FIELD on api1", (a) => {
    expect(codes(a)).toEqual([["INVALID_FIELD", ["api1"]]]);
  });
  it("another part's input is refused, not ignored", () => {
    expect(codes({ limitPerUnit: 5 })).toEqual([["INVALID_FIELD", ["api1"]]]);
  });
  it("zero wait and a zero price are allowed", () => {
    expect(codes({ waitMs: 0, pricePerUnit: 0 })).toEqual([]);
  });
  it("a rented part's limit must be above 0", () => {
    const queue = { settings: { totalUsers: 0, hopMs: 1, fastFailMs: 1 }, nodes: [{ id: "queue1", type: "queue", params: { instances: 1, size: "S", assumptions: { limitPerUnit: 0 } } }], edges: [] };
    const r = analyze(queue);
    expect(r.status === "invalid" && r.errors.map((e) => e.code)).toEqual(["INVALID_FIELD"]);
  });
  // The engine's outputs are never Infinity, so inputs are kept where the sums can't overflow.
  it("values too extreme to calculate with are refused; the extremes allowed stay finite", () => {
    expect(codes({ workMs: 1e-320 })).toHaveLength(1);
    expect(codes({ pricePerUnit: 1e308 })).toHaveLength(1);
    for (const workMs of [1e-6, 1e9]) {
      const r = ok(monolith(6000, { workMs, waitMs: 1e9, pricePerUnit: 1e9 }));
      const walk = (v: unknown): void => {
        if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
        else if (v && typeof v === "object") Object.values(v).forEach(walk);
      };
      walk(r);
    }
  });
});
