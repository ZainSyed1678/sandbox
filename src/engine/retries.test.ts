// D30: client retries. Golden numbers hand-calculated in D30c before the code existed.
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Model } from "./types";
import asyncTemplate from "../templates/async.json";
import monolith from "../templates/monolith.json";
import readHeavy from "../templates/read-heavy.json";
import threeTier from "../templates/three-tier.json";

const ok = (m: unknown): AnalysisResult => {
  const r = analyze(m);
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
};
const total = (f: { reads: number; writes: number }) => f.reads + f.writes;

const withRetries = (doc: { model: unknown }, retries: number | undefined, users?: number, kill: string[] = []): Model => {
  const m = structuredClone(doc.model) as Model;
  if (users !== undefined) m.settings.totalUsers = users;
  m.nodes = m.nodes.map((n) => {
    if (n.type === "client") return { ...n, params: retries === undefined ? n.params : { ...n.params, retries } } as typeof n;
    return kill.includes(n.id) ? ({ ...n, killed: true } as typeof n) : n;
  });
  return m;
};

/** D30c partial failure: client1 → dns1 → api1, api2 (1 × M each). */
const dnsPair = (users: number, retries: number, kill: string[] = []): Model => ({
  settings: { totalUsers: users, hopMs: 1, fastFailMs: 1 },
  nodes: [
    { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8, retries } },
    { id: "dns1", type: "dns", params: {} },
    { id: "api1", type: "api", params: { instances: 1, size: "M" }, ...(kill.includes("api1") ? { killed: true } : {}) },
    { id: "api2", type: "api", params: { instances: 1, size: "M" } },
  ] as Model["nodes"],
  edges: [
    { id: "c-d", source: "client1", target: "dns1", ratio: 1, carries: "both" },
    { id: "d-a1", source: "dns1", target: "api1", ratio: 1, carries: "both" },
    { id: "d-a2", source: "dns1", target: "api2", ratio: 1, carries: "both" },
  ],
});

describe("D30a the setting", () => {
  it("retries must be a whole number from 0 to 5", () => {
    for (const bad of [-1, 6, 1.5]) expect(analyze(withRetries(monolith, bad)).status, String(bad)).toBe("invalid");
    expect(analyze(withRetries(monolith, 5)).status).toBe("ok");
  });
  it("absent and 0 analyse identically to today, for every template", () => {
    for (const doc of [monolith, threeTier, readHeavy, asyncTemplate]) {
      const before = ok(doc.model);
      expect(ok(withRetries(doc, 0))).toEqual(before);
      expect(before.clients.client1).not.toHaveProperty("attempts");
    }
  });
});

describe("D30b/c overload: retries don't add capacity", () => {
  it("Monolith at 6,000, 1 retry: success stays 5/6; api1 offered 500 ÷ (1 − √(1/6)) = 844.95", () => {
    const r = ok(withRetries(monolith, 1));
    const f = Math.sqrt(1 / 6);
    expect(r.overall.successCombined).toBeCloseTo(5 / 6, 9);
    expect(total(r.nodes.api1!.offered)).toBeCloseTo(500 / (1 - f), 6);
    expect(total(r.nodes.api1!.offered)).toBeCloseTo(844.949, 2);
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(1.68990, 4);
    expect(total(r.nodes.db1!.offered)).toBeCloseTo(500, 6);
    // Demand stays the users' requests (600 × (1 − 0.8) is 119.99999999999997 in floating point: D3, unrounded).
    expect(r.clients.client1!.demand.reads).toBeCloseTo(480, 9);
    expect(r.clients.client1!.demand.writes).toBeCloseTo(120, 9);
    expect(total(r.clients.client1!.attempts!)).toBeCloseTo(844.949, 2);
  });
  it("2 retries: f³ = 1/6, api1 offered 1,111.9 (222%), success still 5/6", () => {
    const r = ok(withRetries(monolith, 2));
    const f = Math.cbrt(1 / 6);
    expect(f).toBeCloseTo(0.550321, 6);
    expect(total(r.nodes.api1!.offered)).toBeCloseTo(500 / (1 - f), 6);
    expect(total(r.nodes.api1!.offered)).toBeCloseTo(1111.9, 1);
    expect(r.overall.successCombined).toBeCloseTo(5 / 6, 9);
  });
});

describe("D30c partial failure: retries help", () => {
  it("api1 down behind DNS at 4,000, 2 retries: f = ½, A = 1.75, 700 attempts, api2 70%, 87.5%", () => {
    const r = ok(dnsPair(4000, 2, ["api1"]));
    expect(total(r.clients.client1!.attempts!)).toBeCloseTo(700, 9);
    expect(total(r.nodes.api2!.offered)).toBeCloseTo(350, 9);
    expect(r.nodes.api2!.offeredLoad).toBeCloseTo(0.7, 12);
    expect(r.overall.successCombined).toBeCloseTo(0.875, 12);
    expect(ok(dnsPair(4000, 0, ["api1"])).overall.successCombined).toBeCloseTo(0.5, 12);
  });
  it("latency is 1.75 × one attempt's latency at the same load (700 req/s, no retries)", () => {
    const withR = ok(dnsPair(4000, 2, ["api1"]));
    const once = ok(dnsPair(7000, 0, ["api1"]));
    expect(withR.overall.latencyCombinedMs!).toBeCloseTo(1.75 * once.overall.latencyCombinedMs!, 9);
    expect(withR.clients.client1!.latencyMs.reads!).toBeCloseTo(1.75 * once.clients.client1!.latencyMs.reads!, 9);
  });
  it("at 12,000 both servers are overloaded: each offered 1,111.9, success still 5/6", () => {
    const r = ok(dnsPair(12000, 2));
    expect(total(r.nodes.api1!.offered)).toBeCloseTo(500 / (1 - Math.cbrt(1 / 6)), 6);
    expect(r.overall.successCombined).toBeCloseTo(5 / 6, 9);
  });
});

describe("D30b everything down, potential, SPOFs", () => {
  it("Monolith, api1 down at 4,000, 3 retries: A = 4, api1 offered 1,600, success 0", () => {
    const r = ok(withRetries(monolith, 3, 4000, ["api1"]));
    expect(total(r.nodes.api1!.offered)).toBe(1600);
    expect(r.overall.successCombined).toBe(0);
  });
  it("potential load and recommendations use demand without retries; SPOFs unchanged", () => {
    const plain = ok(monolith.model);
    const retried = ok(withRetries(monolith, 2));
    expect(retried.nodes.api1!.potential).toEqual(plain.nodes.api1!.potential);
    expect(retried.nodes.api1!.recommendation).toEqual(plain.nodes.api1!.recommendation);
    expect(retried.spofs).toEqual(plain.spofs);
  });
});
