import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Edge, Model, ModelNode, Result } from "./types";

/** Narrows to an analysed result, failing the test if validation rejected the model. */
function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(`expected analysis, got errors: ${JSON.stringify(r.errors)}`);
  return r;
}

// Numbers below are hand-calculated from the PROVISIONAL registry:
// api: M = 500 rps/instance, S = 250, base 5 ms;  sql: M = 1000 ops/s, L = 2000, base 10 ms.

const e = (source: string, target: string): Edge => ({ id: `${source}->${target}`, source, target, ratio: 1, carries: "both" });
const client = (id: string, userShare = 1, requestsPerUserPerMin = 6, readRatio = 0.8): ModelNode => ({
  id,
  type: "client",
  params: { userShare, requestsPerUserPerMin, readRatio },
});

function skeleton(totalUsers: number): Model {
  return {
    settings: { totalUsers, hopMs: 1, fastFailMs: 1 },
    nodes: [client("client"), { id: "api", type: "api", params: { instances: 1, size: "M" } }, { id: "db", type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } }],
    edges: [e("client", "api"), e("api", "db")],
  };
}

describe("analyze: Client → API → SQL DB", () => {
  it("healthy: 1,000 users ⇒ 100 rps, everything succeeds, L = 19.36 ms", () => {
    const r = ok(analyze(skeleton(1000)));
    // api ρ = 100/500 = 0.2 ⇒ W = 5/0.8 = 6.25; db ρ = 0.1 ⇒ W = 10/0.9 = 11.11
    // L_api = 6.25 + 1 + 11.11 = 18.36; client adds one hop ⇒ 19.36
    expect(r.status).toBe("ok");
    expect(r.notices).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.overall.status).toBe("ok");
    expect(r.clients.client!.demand.reads).toBeCloseTo(80);
    expect(r.clients.client!.demand.writes).toBeCloseTo(20); // 100 × (1 − 0.8) = 19.999…96 in floating point
    expect(r.nodes.api!.utilization).toBeCloseTo(0.2);
    expect(r.nodes.db!.latency.meanMs).toBeCloseTo(11.111, 3);
    expect(r.overall.successCombined).toBe(1);
    expect(r.overall.latencyCombinedMs).toBeCloseTo(19.361, 3);
    expect(r.overall.unreliable).toBe(false);
  });

  it("overloaded API: 10,000 users ⇒ half the requests fail, latency flagged unreliable", () => {
    const r = ok(analyze(skeleton(10_000)));
    // 1000 rps into a 500 rps API ⇒ d = 0.5, saturated ⇒ W = 5/0.01 = 500
    // db receives 500 ⇒ ρ 0.5 ⇒ W = 20;  L_api = 500 + 1 + 20 = 521
    // client: half its requests are dropped at the API and fail fast (1 ms):
    //   L' = 0.5 × 521 + 0.5 × 1 = 261;  L_client = 1 (hop) + 261 = 262
    expect(r.nodes.api!.offeredLoad).toBeCloseTo(2);
    expect(r.nodes.db!.offered.reads + r.nodes.db!.offered.writes).toBeCloseTo(500);
    expect(r.overall.successCombined).toBeCloseTo(0.5);
    expect(r.overall.latencyCombinedMs).toBeCloseTo(262);
    expect(r.overall.unreliable).toBe(true);
    expect(r.nodes.api!.latency.percentileStatus).toBe("saturated");
  });

  it("overall success is weighted by demand, separately per class", () => {
    // a: 9,000 users × 6 rpm = 900 rps, all reads, healthy path.
    // b: 1,000 users × 30 rpm = 500 rps, all writes, API capacity 250 ⇒ success 0.5.
    const model: Model = {
      settings: { totalUsers: 10_000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        client("a", 9, 6, 1),
        client("b", 1, 30, 0),
        { id: "api1", type: "api", params: { instances: 2, size: "M" } },
        { id: "api2", type: "api", params: { instances: 1, size: "S" } },
        { id: "db1", type: "sql", params: { size: "L", readReplicas: 0, replicationCost: 1 } },
        { id: "db2", type: "sql", params: { size: "L", readReplicas: 0, replicationCost: 1 } },
      ],
      edges: [e("a", "api1"), e("api1", "db1"), e("b", "api2"), e("api2", "db2")],
    };
    const r = ok(analyze(model));
    expect(r.overall.success.reads).toBe(1);
    expect(r.overall.success.writes).toBeCloseTo(0.5);
    expect(r.overall.successCombined).toBeCloseTo((900 * 1 + 500 * 0.5) / 1400); // 0.8214
    expect(r.clients.a!.success.writes).toBeNull(); // a sends no writes
  });

  it("zero users ⇒ success and latency are null (not 100%), nodes idle", () => {
    const r = ok(analyze(skeleton(0)));
    expect(r.overall).toEqual({
      status: "noDemand",
      success: { reads: null, writes: null },
      successCombined: null,
      latencyMs: { reads: null, writes: null },
      latencyCombinedMs: null,
      unreliable: false,
    });
    expect(r.nodes.api!.utilization).toBe(0);
  });

  it("does not mutate its input", () => {
    const model = skeleton(10_000);
    const before = structuredClone(model);
    analyze(model);
    expect(model).toEqual(before);
  });

  it.each([0, 1000, 10_000])("output is finite and JSON-serialisable (%i users)", (users) => {
    const r = analyze(skeleton(users));
    expect(JSON.parse(JSON.stringify(r))).toEqual(r); // Infinity/NaN would become null and fail
  });
});

describe("analyze: D11 contract", () => {
  it("invalid input ⇒ status invalid with every error, and no analysis", () => {
    const m = skeleton(1000);
    m.edges[0]!.ratio = -1; // schema
    m.edges.push(e("api", "ghost")); // dangling
    m.nodes.push({ id: "db", type: "sql", params: { size: "S", readReplicas: 0, replicationCost: 1 } }); // duplicate
    const r = analyze(m);
    expect(r.status).toBe("invalid");
    if (r.status !== "invalid") return;
    expect(r.errors.map((x) => x.code).sort()).toEqual(["DANGLING_EDGE", "DUPLICATE_ID", "INVALID_FIELD"]);
    expect(r).not.toHaveProperty("nodes");
  });

  it("cycle ⇒ invalid with CYCLE (analysis suspended, not partial)", () => {
    const m = skeleton(1000);
    m.nodes.push({ id: "api2", type: "api", params: { instances: 1, size: "M" } });
    m.edges.push(e("api", "api2"), e("api2", "api"));
    const r = analyze(m);
    expect(r).toMatchObject({ status: "invalid", errors: [{ code: "CYCLE", nodeIds: ["api", "api2"] }] });
  });

  // Each case is wrapped in [ ]: it.each spreads array entries as arguments, so a bare [] would test `undefined`.
  it.each([[null], [undefined], ["graph"], [7], [[]], [{ nodes: 3 }]])("garbage input (%j) ⇒ invalid, never throws", (input) => {
    expect(analyze(input).status).toBe("invalid");
  });

  it("empty canvas ⇒ incomplete, usable, finite zero results", () => {
    const r = ok(analyze({ settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 }, nodes: [], edges: [] }));
    expect(r.status).toBe("incomplete");
    expect(r.notices.map((n) => n.code)).toEqual(["EMPTY_CANVAS"]);
    expect(r.nodes).toEqual({});
    expect(r.overall.status).toBe("noDemand");
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it("unreachable node ⇒ incomplete, but the reachable part is analysed", () => {
    const m = skeleton(1000);
    m.nodes.push({ id: "orphan", type: "api", params: { instances: 1, size: "M" } });
    const r = ok(analyze(m));
    expect(r.status).toBe("incomplete");
    expect(r.notices).toMatchObject([{ code: "UNREACHABLE_NODE", nodeIds: ["orphan"] }]);
    expect(r.overall.successCombined).toBe(1);
    expect(r.nodes.orphan!.status).toBe("idle");
  });

  it("deterministic: shuffled nodes and edges ⇒ identical result", () => {
    const m = skeleton(10_000);
    const shuffled = { ...m, nodes: [...m.nodes].reverse(), edges: [...m.edges].reverse() };
    expect(analyze(shuffled)).toEqual(analyze(m));
  });

  it("layout and unknown extra fields never change results", () => {
    const withLayout = { ...skeleton(1000), layout: { positions: { api: { x: 5, y: 9 } } } };
    expect(analyze(withLayout)).toEqual(analyze(skeleton(1000)));
  });

  it("LB without targets ⇒ incomplete, requests through it fail (D13)", () => {
    const m = skeleton(1000);
    m.nodes.push({ id: "lb", type: "lb", params: { instances: 1, size: "M" } });
    m.edges = [e("client", "lb")];
    m.nodes = m.nodes.filter((n) => n.type !== "api" && n.type !== "sql");
    const r = ok(analyze(m));
    expect(r.status).toBe("incomplete");
    expect(r.notices.map((n) => n.code)).toEqual(["LB_NO_TARGETS"]);
    expect(r.overall.successCombined).toBe(0);
  });
});

describe("analyze: D15 queue backlog", () => {
  // 1,000 users × 6 rpm = 100 writes/s → queue (M: 10,000 msg/s) → worker (S: 50 jobs/s per instance).
  const queueModel = (workerInstances: number): Model => ({
    settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      client("client", 1, 6, 0),
      { id: "queue", type: "queue", params: { instances: 1, size: "M" } },
      { id: "worker", type: "worker", params: { instances: workerInstances, size: "S" } },
    ],
    edges: [e("client", "queue"), e("queue", "worker")],
  });

  it("worker at 200% ⇒ QUEUE_BACKLOG growing at 100 − 50 = 50 msg/s; users unaffected", () => {
    const r = ok(analyze(queueModel(1)));
    expect(r.warnings).toMatchObject([{ code: "QUEUE_BACKLOG", severity: "warning", nodeIds: ["worker"], edgeIds: ["queue->worker"] }]);
    expect(r.warnings[0]!.message).toContain("50.0 msg/s");
    const w = r.nodes.worker!;
    expect((w.offered.reads + w.offered.writes) * w.dropFraction).toBeCloseTo(50); // the rate the backlog grows
    expect(r.status).toBe("ok"); // a warning doesn't make the design incomplete
    expect(r.overall.success.writes).toBe(1);
    expect(r.overall.unreliable).toBe(false);
  });

  it("workers keeping up (2 × 50 = 100 jobs/s, exactly at capacity) ⇒ no warning", () => {
    expect(ok(analyze(queueModel(2))).warnings).toEqual([]);
  });
});


describe("analyze: D16 SQL replicas wired through", () => {
  it("R = 2 on the skeleton: reads go to the replica pool, writes to the primary, replication counted", () => {
    const m = skeleton(1000); // 100 rps: 80 r / 20 w → api (M) → db (M = 1000 ops/s per instance)
    const db = m.nodes.find((n) => n.id === "db")!;
    if (db.type === "sql") db.params.readReplicas = 2;
    const r = ok(analyze(m)).nodes.db!;
    expect(r.pools!.primary.offered.reads).toBe(0);
    expect(r.pools!.primary.offered.writes).toBeCloseTo(20); // 100 × 0.2 is 19.99… in floating point
    expect(r.pools!.replicas!.offered.reads).toBeCloseTo(80);
    expect(r.pools!.replicas!.offered.writes).toBeCloseTo(40); // 20 accepted writes × 2 replicas
  });
});

describe("analyze: D5d NoSQL store", () => {
  it("3 instances share load evenly: capacity = 3 × per instance (S = 2,000 ⇒ 6,000)", () => {
    // 30,000 users × 6 rpm = 3,000 ops/s ⇒ offered load 0.5; W = 5 / 0.5 = 10.
    const r = ok(
      analyze({
        settings: { totalUsers: 30_000, hopMs: 1, fastFailMs: 1 },
        nodes: [client("client"), { id: "kv", type: "nosql", params: { instances: 3, size: "S" } }],
        edges: [e("client", "kv")],
      }),
    );
    expect(r.nodes.kv!.offeredLoad).toBeCloseTo(0.5);
    expect(r.nodes.kv!.latency.meanMs).toBeCloseTo(10);
    expect(r.nodes.kv!.pools).toBeUndefined(); // no SQL pools
  });
});

describe("analyze: D7/D17 DNS resolver", () => {
  it("Client (100 rps) → DNS → LB → API → DB: LB receives 80 r / 20 w unchanged; DNS shows load 0, W 0", () => {
    const m = skeleton(1000); // 100 rps
    m.nodes.push({ id: "dns", type: "dns", params: {} }, { id: "lb", type: "lb", params: { instances: 1, size: "M" } });
    m.edges = [e("client", "dns"), e("dns", "lb"), e("lb", "api"), e("api", "db")];
    const r = ok(analyze(m));
    expect(r.nodes.lb!.offered.reads).toBeCloseTo(80);
    expect(r.nodes.lb!.offered.writes).toBeCloseTo(20);
    const dns = r.nodes.dns!;
    expect(dns).toMatchObject({ offeredLoad: 0, utilization: 0, dropFraction: 0 });
    expect(dns.latency.meanMs).toBe(0);
  });
});

