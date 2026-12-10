// D31: SQL failover and cache fallback. Golden numbers hand-calculated in D31e before the code existed.
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Model, ModelNode } from "./types";
import readHeavy from "../templates/read-heavy.json";
import threeTier from "../templates/three-tier.json";
import { TEMPLATES } from "../templates";
import { SCENARIOS } from "../scenarios";
import { LESSONS } from "../learn";
import { modelAt } from "../scenarios/scenarios";
import { parseDocument } from "../store/document";

const ok = (m: unknown): AnalysisResult => {
  const r = analyze(m);
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
};
const total = (f: { reads: number; writes: number }) => f.reads + f.writes;
const codes = (r: AnalysisResult) => r.warnings.map((w) => w.code);

type Patch = { params?: Record<string, unknown>; killed?: boolean; primaryKilled?: boolean };
/** The document's model at `users`, with per-node patches applied. */
const edit = (doc: { model: unknown }, users: number, patches: Record<string, Patch> = {}): Model => {
  const m = structuredClone(doc.model) as Model;
  m.settings.totalUsers = users;
  m.nodes = m.nodes.map((n) => {
    const p = patches[n.id];
    if (!p) return n;
    const { params, ...flags } = p;
    return { ...n, ...flags, params: { ...n.params, ...params } } as ModelNode;
  });
  return m;
};

/** D31e: client1 (reads 0.8) → db1 (M, R replicas). */
const direct = (users: number, R: number, db: Patch = {}): Model => ({
  settings: { totalUsers: users, hopMs: 1, fastFailMs: 1 },
  nodes: [
    { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
    { id: "db1", type: "sql", ...db, params: { size: "M", readReplicas: R, replicationCost: 1, ...db.params } } as ModelNode,
  ],
  edges: [{ id: "c-db", source: "client1", target: "db1", ratio: 1, carries: "both" }],
});

describe("D31a the settings", () => {
  it("failover and fallback must be booleans", () => {
    expect(analyze(direct(1000, 1, { params: { failover: "yes" } })).status).toBe("invalid");
    expect(analyze(edit(readHeavy, 1000, { cache1: { params: { fallback: 1 } } })).status).toBe("invalid");
    expect(analyze(edit(readHeavy, 1000, { cdn1: { params: { fallback: true } } })).status).toBe("ok");
  });
  it("up, a node with the option on analyses like one without it", () => {
    const on = ok(edit(readHeavy, 12000, { cache1: { params: { fallback: true } }, cdn1: { params: { fallback: true } } }));
    const plain = ok(edit(readHeavy, 12000));
    expect(on.nodes).toEqual(plain.nodes);
    expect(on.overall).toEqual(plain.overall);
  });
});

describe("D31b SQL failover", () => {
  it("Classic 3-tier at 9,000, primary down, failover absent: 80%, stale reads", () => {
    const r = ok(edit(threeTier, 9000, { db1: { primaryKilled: true } }));
    expect(r.overall.successCombined).toBeCloseTo(0.8, 12);
    expect(codes(r)).toContain("STALE_READS");
  });
  it("failover on, R = 1: the promoted replica serves 900 ÷ 1,000 = 90%, no replicas left, 100%", () => {
    const r = ok(edit(threeTier, 9000, { db1: { primaryKilled: true, params: { failover: true } } }));
    const db1 = r.nodes.db1!;
    expect(total(db1.pools!.primary.offered)).toBeCloseTo(900, 9);
    expect(db1.pools!.primary.offeredLoad).toBeCloseTo(0.9, 12);
    expect(db1.pools!.replicas).toBeNull();
    expect(r.overall.successCombined).toBeCloseTo(1, 12);
    expect(codes(r)).not.toContain("STALE_READS");
  });
  it("R = 2 at 12,000: primary 24%, one replica 1,200 ÷ 1,000 = 120%, 13/15 succeed, pressure 40", () => {
    const r = ok(direct(12000, 2, { primaryKilled: true, params: { failover: true } }));
    const db1 = r.nodes.db1!;
    expect(db1.pools!.primary.offeredLoad).toBeCloseTo(0.24, 12);
    expect(total(db1.pools!.replicas!.offered)).toBeCloseTo(1200, 9);
    expect(db1.pools!.replicas!.offeredLoad).toBeCloseTo(1.2, 12);
    expect(db1.offeredLoad).toBeCloseTo(1.2, 12);
    expect(r.clients.client1!.success.reads).toBeCloseTo(5 / 6, 12);
    expect(r.clients.client1!.success.writes).toBeCloseTo(1, 12);
    expect(r.overall.successCombined).toBeCloseTo(13 / 15, 12);
    expect(r.warnings.find((w) => w.code === "REPLICATION_PRESSURE")?.message).toContain("40");
    expect(r.cost.monthlyUsd).toBe(600);
  });
  it("R = 2, failover absent: writes fail, replicas 960 ÷ 2,000 = 48%, 80%", () => {
    const r = ok(direct(12000, 2, { primaryKilled: true }));
    expect(r.nodes.db1!.pools!.replicas!.offeredLoad).toBeCloseTo(0.48, 12);
    expect(r.overall.successCombined).toBeCloseTo(0.8, 12);
    expect(r.cost.monthlyUsd).toBe(600);
  });
  it("no failover possible: R = 0, or the whole node killed ⇒ identical to failover absent", () => {
    expect(ok(direct(6000, 0, { primaryKilled: true, params: { failover: true } }))).toEqual(ok(direct(6000, 0, { primaryKilled: true })));
    expect(ok(direct(6000, 2, { killed: true, params: { failover: true } }))).toEqual(ok(direct(6000, 2, { killed: true })));
  });
  it("SPOFs follow: Classic 3-tier's primary is one without failover, not with it; R = 0 still is", () => {
    const isPrimarySpof = (r: AnalysisResult) => r.spofs.some((s) => s.nodeId === "db1" && s.part === "primary");
    expect(isPrimarySpof(ok(edit(threeTier, 12000)))).toBe(true);
    expect(isPrimarySpof(ok(edit(threeTier, 12000, { db1: { params: { failover: true } } })))).toBe(false);
    expect(isPrimarySpof(ok(edit(threeTier, 12000, { db1: { params: { failover: true, readReplicas: 0 } } })))).toBe(true);
  });
  it("recommendations don't change with a promoted primary", () => {
    const killed = ok(direct(12000, 2, { primaryKilled: true, params: { failover: true } }));
    expect(killed.nodes.db1!.recommendation).toEqual(ok(direct(12000, 2)).nodes.db1!.recommendation);
  });
});

describe("D31c cache fallback", () => {
  const down = (fallback?: boolean) => ok(edit(readHeavy, 12000, { cache1: { killed: true, ...(fallback === undefined ? {} : { params: { fallback } }) } }));

  it("Read-heavy at 12,000, cache1 down, fallback absent: 20% (D29g)", () => {
    expect(down().overall.successCombined).toBeCloseTo(0.2, 12);
  });
  it("fallback on: all 960 reads reach db1, replicas 120%, 86.7% succeed, pressure 40", () => {
    const r = down(true);
    expect(r.nodes.cache1!.status).toBe("down");
    expect(total(r.nodes.cache1!.accepted)).toBe(0);
    expect(r.edges["cache1->db1"]!.traffic.reads).toBeCloseTo(960, 9);
    expect(r.nodes.db1!.pools!.primary.offeredLoad).toBeCloseTo(0.24, 12);
    expect(r.nodes.db1!.pools!.replicas!.offeredLoad).toBeCloseTo(1.2, 12);
    expect(r.clients.client1!.success.reads).toBeCloseTo(5 / 6, 12);
    expect(r.overall.successCombined).toBeCloseTo(1040 / 1200, 12);
    expect(r.warnings.find((w) => w.code === "REPLICATION_PRESSURE")?.message).toContain("40");
  });
  it("latency: the dead cache's own wait is fastFailMs, then the origin", () => {
    const r = down(true);
    const L = r.nodes.db1!.latency.endToEndMs.reads;
    expect(r.nodes.cache1!.latency.meanMs).toBe(1);
    expect(r.nodes.cache1!.latency.endToEndMs.reads).toBeCloseTo(1 + 1 + ((5 / 6) * L + (1 / 6) * 1), 9);
  });
  it("potential: db1 sees 960 reads, so D21 picks L with no replicas for +$0 (null with cache1 up)", () => {
    const r = down(true);
    expect(r.nodes.db1!.potential.demand.reads).toBeCloseTo(960, 9);
    expect(r.nodes.db1!.recommendation).toEqual({ kind: "sql", size: { current: "M", needed: "L" }, replicas: { current: 1, needed: 0 }, monthlyCostDeltaUsd: 0 });
    expect(ok(edit(readHeavy, 12000)).nodes.db1!.recommendation).toBeUndefined();
  });
  it("SPOFs follow: cache1 is one without fallback, not with it", () => {
    const isSpof = (r: AnalysisResult) => r.spofs.some((s) => s.nodeId === "cache1");
    expect(isSpof(ok(edit(readHeavy, 12000)))).toBe(true);
    expect(isSpof(ok(edit(readHeavy, 12000, { cache1: { params: { fallback: true } } })))).toBe(false);
  });
  it("a cache with no origin (D14), killed: fallback changes nothing", () => {
    const lone = (fallback?: boolean): Model => ({
      settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
        { id: "cache1", type: "cache", killed: true, params: { instances: 1, size: "M", hitRate: 0.9, ...(fallback === undefined ? {} : { fallback }) } } as ModelNode,
      ],
      edges: [{ id: "c-k", source: "client1", target: "cache1", ratio: 1, carries: "both" }],
    });
    const plain = ok(lone());
    const on = ok(lone(true));
    expect(on.overall).toEqual(plain.overall);
    expect(on.clients).toEqual(plain.clients);
  });
});

describe("D31e unchanged with the options absent or false", () => {
  /** Every node that can take an option gets it set to false. */
  const withFalse = (m: Model): Model => ({
    ...m,
    nodes: m.nodes.map((n) =>
      n.type === "sql" ? { ...n, params: { ...n.params, failover: false } } : n.type === "cache" || n.type === "cdn" ? { ...n, params: { ...n.params, fallback: false } } : n,
    ) as ModelNode[],
  });
  const models = (doc: unknown): Model => {
    const parsed = parseDocument(JSON.stringify(doc));
    if (!parsed.ok) throw new Error("document doesn't parse");
    return parsed.doc.model;
  };
  it("every template, scenario and lesson stop", () => {
    const cases: [string, Model][] = [];
    for (const t of TEMPLATES) cases.push([t.id, models(t.document)]);
    for (const s of SCENARIOS) {
      cases.push([`${s.id} start`, models(s.start)]);
      if (s.solution) cases.push([`${s.id} solution`, models(s.solution)]);
    }
    for (const l of LESSONS) {
      const m = models(l.document);
      l.stops.forEach((stop, i) => cases.push([`${l.id} stop ${i + 1}`, modelAt(m, stop.users ?? m.settings.totalUsers, stop.kill)]));
    }
    expect(cases.length).toBeGreaterThan(30);
    for (const [name, m] of cases) {
      // Lessons with options on (D31f) are their own goldens: compare only documents without them.
      if (JSON.stringify(m).match(/"(failover|fallback)":true/)) continue;
      expect(ok(withFalse(m)), name).toEqual(ok(m));
      // Every node down, one at a time, too: the options only act on a failure.
      for (const n of m.nodes) {
        if (n.type === "client") continue;
        const killed = { ...m, nodes: m.nodes.map((x) => (x.id === n.id ? { ...x, killed: true } : x)) as ModelNode[] };
        expect(ok(withFalse(killed)), `${name}, ${n.id} down`).toEqual(ok(killed));
        if (n.type !== "sql") continue;
        const primary = { ...m, nodes: m.nodes.map((x) => (x.id === n.id ? { ...x, primaryKilled: true } : x)) as ModelNode[] };
        expect(ok(withFalse(primary)), `${name}, ${n.id}'s primary down`).toEqual(ok(primary));
      }
    }
  });
});
