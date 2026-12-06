import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Result } from "./types";

// D9 / D18 failure injection, end to end. Input is plain JSON (as the UI will send it).
// Registry: api M = 500 rps, 5 ms; sql M = 1,000 ops/s, 10 ms. hop 1 ms, fastFail 1 ms.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const edge = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1 });
const client = (id: string) => ({ id, type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } });

/** 1,000 users × 6 rpm = 100 rps: client → api → db. Extra fields are merged into each node. */
function skeleton(extra: { client?: object; api?: object; db?: object } = {}) {
  return {
    settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { ...client("client"), ...extra.client },
      { id: "api", type: "api", params: { instances: 1, size: "M" }, ...extra.api },
      { id: "db", type: "sql", params: { size: "M" }, ...extra.db },
    ],
    edges: [edge("client", "api"), edge("api", "db")],
  };
}

describe("D9a/D18a kill switches", () => {
  it("killed API ⇒ down: every request fails fast at the API", () => {
    const r = ok(analyze(skeleton({ api: { killed: true } })));
    expect(r.nodes.api).toMatchObject({ status: "down", dropFraction: 1, offeredLoad: null, utilization: 0 });
    expect(r.overall.success).toEqual({ reads: 0, writes: 0 });
    expect(r.overall.latencyCombinedMs).toBeCloseTo(2); // hop 1 + fastFail 1
    expect(r.nodes.db!.status).toBe("idle");
  });

  it("config preserved: killed: false gives exactly the baseline result (kill then restore)", () => {
    expect(analyze(skeleton({ api: { killed: false } }))).toEqual(analyze(skeleton()));
  });

  it("killed SQL node with R = 2 ⇒ both pools down; reads and writes fail", () => {
    const r = ok(analyze(skeleton({ db: { params: { size: "M", readReplicas: 2 }, killed: true } })));
    expect(r.nodes.db!.pools!.primary.status).toBe("down");
    expect(r.nodes.db!.pools!.replicas!.status).toBe("down");
    expect(r.overall.success).toEqual({ reads: 0, writes: 0 });
  });

  it("clients have no kill switch: killed on a client is ignored", () => {
    expect(analyze(skeleton({ client: { killed: true } }))).toEqual(analyze(skeleton()));
  });

  it("killed must be a boolean ⇒ INVALID_FIELD", () => {
    const r = analyze(skeleton({ api: { killed: "yes" } }));
    expect(r.status).toBe("invalid");
    expect(r.status === "invalid" && r.errors.map((e) => e.code)).toEqual(["INVALID_FIELD"]);
  });
});

describe("D7 killed DNS", () => {
  // Two clients, 50 rps each: "web" resolves through DNS, "partner" calls the API directly.
  const model = (dnsKilled: boolean) => ({
    settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      client("web"),
      client("partner"),
      { id: "dns", type: "dns", params: {}, killed: dnsKilled },
      { id: "api", type: "api", params: { instances: 1, size: "M" } },
    ],
    edges: [edge("web", "dns"), edge("dns", "api"), edge("partner", "api")],
  });

  it("success 0 for clients routed through it; a client not routed through it is unaffected", () => {
    const r = ok(analyze(model(true)));
    expect(r.clients.web!.successCombined).toBe(0);
    expect(r.clients.partner!.successCombined).toBe(1);
    expect(ok(analyze(model(false))).clients.web!.successCombined).toBe(1);
  });

  it("requests fail fast: web latency = 0 (free hop) + fastFail", () => {
    expect(ok(analyze(model(true))).clients.web!.latencyCombinedMs).toBeCloseTo(1);
  });
});

describe("D9a/D18 SQL primary killed (no automatic promotion)", () => {
  const replicas = (readReplicas: number) => ({ params: { size: "M", readReplicas } });

  it("R = 2: writes fail, reads keep being served, nothing replicates, STALE_READS", () => {
    const r = ok(analyze(skeleton({ db: { ...replicas(2), primaryKilled: true } })));
    expect(r.overall.success.writes).toBe(0);
    expect(r.overall.success.reads).toBe(1);
    const db = r.nodes.db!;
    expect(db.pools!.primary.status).toBe("down");
    expect(db.pools!.replicas!.offered.writes).toBe(0); // no accepted primary writes ⇒ no replication
    expect(db.pools!.replicas!.status).toBe("active");
    expect(r.warnings).toMatchObject([{ code: "STALE_READS", severity: "warning", nodeIds: ["db"] }]);
  });

  it("R = 0: reads and writes both fail; no stale-read warning (nothing serves reads)", () => {
    const r = ok(analyze(skeleton({ db: { ...replicas(0), primaryKilled: true } })));
    expect(r.overall.success).toEqual({ reads: 0, writes: 0 });
    expect(r.warnings).toEqual([]);
  });

  it("node killed dominates primaryKilled: both pools down, no stale-read warning", () => {
    const r = ok(analyze(skeleton({ db: { ...replicas(2), primaryKilled: true, killed: true } })));
    expect(r.nodes.db!.pools!.replicas!.status).toBe("down");
    expect(r.overall.success).toEqual({ reads: 0, writes: 0 });
    expect(r.warnings).toEqual([]);
  });

  it("no reads arriving ⇒ nothing can be stale ⇒ no STALE_READS", () => {
    const writesOnly = { params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0 } };
    const r = ok(analyze(skeleton({ client: writesOnly, db: { ...replicas(2), primaryKilled: true } })));
    expect(r.warnings).toEqual([]);
  });

  it("primaryKilled only exists on SQL: ignored elsewhere", () => {
    expect(analyze(skeleton({ api: { primaryKilled: true } }))).toEqual(analyze(skeleton()));
  });
});

/** client (users / 10 rps, 80 % reads) → splitter → targets. Edges: [target, carries?]. Extra node fields per id. */
function split(
  splitter: "lb" | "dns" | "queue",
  targets: { id: string; type?: string; size?: string; carries?: string; killed?: boolean }[],
  totalUsers = 1000,
) {
  return {
    settings: { totalUsers, hopMs: 1, fastFailMs: 1 },
    nodes: [
      client("client"),
      { id: "s", type: splitter, params: splitter === "dns" ? {} : { instances: 1, size: "M" } },
      ...targets.map((t) => ({ id: t.id, type: t.type ?? "api", params: { instances: 1, size: t.size ?? "M" }, killed: t.killed ?? false })),
    ],
    edges: [edge("client", "s"), ...targets.map((t) => ({ ...edge("s", t.id), carries: t.carries ?? "both" }))],
  };
}
const offered = (r: AnalysisResult, id: string) => r.nodes[id]!.offered.reads + r.nodes[id]!.offered.writes;

describe("D9b/D18b LB health checks", () => {
  it("successful rerouting: kill API1 ⇒ API2 receives 100%, client success unchanged", () => {
    const r = ok(analyze(split("lb", [{ id: "api1", killed: true }, { id: "api2" }])));
    expect(offered(r, "api2")).toBeCloseTo(100);
    expect(offered(r, "api1")).toBe(0);
    expect(r.edges["s->api1"]!.status).toEqual({ reads: "targetDown", writes: "targetDown" });
    expect(r.overall.successCombined).toBe(1);
  });

  it("surviving target overload: API2 (S = 250) gets 416.67 rps ⇒ offered load 167%, d 0.4, success 0.6", () => {
    // 416.67 rps = 250 / 0.6: API2 can take 60% of demand.
    const r = ok(analyze(split("lb", [{ id: "api1", killed: true }, { id: "api2", size: "S" }], 25_000 / 6)));
    expect(r.nodes.api2!.offeredLoad).toBeCloseTo(5 / 3);
    expect(r.nodes.api2!.dropFraction).toBeCloseTo(0.4);
    expect(r.overall.successCombined).toBeCloseTo(0.6);
  });

  it("all targets down: no division error, success 0, latency = hop + LB W + fast-fail", () => {
    const r = ok(analyze(split("lb", [{ id: "api1", killed: true }, { id: "api2", killed: true }])));
    expect(r.overall.successCombined).toBe(0);
    // LB: 100 / 10,000 ⇒ W = 1 / 0.99.  client = 1 + 1.0101 + 1 × fastFail
    expect(r.overall.latencyCombinedMs).toBeCloseTo(2 + 1 / 0.99, 6);
    expect(r.edges["s->api2"]!.status.reads).toBe("targetDown");
  });

  it("per-class rerouting: API1 both, API2 reads only; kill API1 ⇒ reads go to API2, writes fail at the LB", () => {
    const r = ok(analyze(split("lb", [{ id: "api1", killed: true }, { id: "api2", carries: "reads" }])));
    expect(r.nodes.api2!.offered.reads).toBeCloseTo(80);
    expect(r.nodes.api2!.offered.writes).toBe(0);
    expect(r.overall.success).toEqual({ reads: 1, writes: 0 });
  });
});

describe("D17b/D18b DNS has no health checks", () => {
  it("DNS → API1 (killed) + API2: API1 keeps its half and those requests fail ⇒ success 0.5", () => {
    const r = ok(analyze(split("dns", [{ id: "api1", killed: true }, { id: "api2" }])));
    expect(offered(r, "api1")).toBeCloseTo(50);
    expect(r.edges["s->api1"]!.status.reads).toBe("active");
    expect(r.overall.successCombined).toBeCloseTo(0.5);
  });
});

describe("D18c queues skip dead consumers", () => {
  // 100 msg/s into a queue; workers are S = 50 jobs/s.
  const queue = (w1Killed: boolean, w2Killed: boolean) =>
    split(
      "queue",
      [
        { id: "w1", type: "worker", size: "S", killed: w1Killed },
        { id: "w2", type: "worker", size: "S", killed: w2Killed },
      ],
      1000,
    );

  it("one worker killed ⇒ the live worker receives 100% (and, at 50 jobs/s, backs up)", () => {
    const r = ok(analyze(queue(true, false)));
    expect(offered(r, "w2")).toBeCloseTo(100);
    expect(offered(r, "w1")).toBe(0);
    expect(r.warnings.filter((w) => w.code === "QUEUE_BACKLOG")).toMatchObject([{ nodeIds: ["w2"] }]); // 100 > 50: w2 alone can't keep up
  });

  it("all workers killed ⇒ each reports its share as backlog (50 + 50 = the full 100); publisher unaffected", () => {
    const r = ok(analyze(queue(true, true)));
    expect(r.warnings.map((w) => [w.code, w.nodeIds[0], w.message.match(/[\d.]+ msg\/s/)![0]])).toEqual([
      ["QUEUE_BACKLOG", "w1", "50.0 msg/s"],
      ["QUEUE_BACKLOG", "w2", "50.0 msg/s"],
    ]);
    expect(r.overall.successCombined).toBe(1);
  });
});
