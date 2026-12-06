import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Result } from "./types";

// D10c / D19c: SPOFs by simulation. n is a SPOF ⇔ killing it takes some client's class from > 0 to 0.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const edge = (source: string, target: string, carries = "both") => ({ id: `${source}->${target}`, source, target, ratio: 1, carries });
const client = (id = "client", readRatio = 0.8) => ({ id, type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio } });
const node = (id: string, type: string, instances = 1, extra = {}) => ({ id, type, params: { instances, size: "M" }, ...extra });
const sql = (id = "db", readReplicas = 0, extra = {}) => ({ id, type: "sql", params: { size: "M", readReplicas }, ...extra });
const model = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 }, nodes, edges });
const both = (clientId = "client") => [
  { clientId, class: "reads" },
  { clientId, class: "writes" },
];

describe("D10c SPOFs", () => {
  it("single API in a chain ⇒ SPOF; the SQL primary (R = 0) too", () => {
    const r = ok(analyze(model([client(), node("api", "api"), sql()], [edge("client", "api"), edge("api", "db")])));
    expect(r.spofs).toEqual([
      { nodeId: "api", part: "node", affected: both() },
      { nodeId: "db", part: "primary", affected: both() },
    ]);
  });

  it("2 APIs behind an LB ⇒ neither API is a SPOF; the LB is", () => {
    const r = ok(
      analyze(
        model(
          [client(), node("lb", "lb"), node("api1", "api"), node("api2", "api")],
          [edge("client", "lb"), edge("lb", "api1"), edge("lb", "api2")],
        ),
      ),
    );
    expect(r.spofs.map((s) => s.nodeId)).toEqual(["lb"]);
  });

  it("a node with 2 instances isn't a candidate (losing one instance is v2)", () => {
    const r = ok(analyze(model([client(), node("api", "api", 2)], [edge("client", "api")])));
    expect(r.spofs).toEqual([]);
  });

  it("zero baseline: a client whose success is already 0 makes nothing a SPOF", () => {
    const r = ok(analyze(model([client(), node("api", "api", 1, { killed: true }), node("next", "api")], [edge("client", "api"), edge("api", "next")])));
    expect(r.spofs).toEqual([]); // api is killed (not a candidate); losing "next" changes nothing
  });

  it("SQL primary is a SPOF for writes even with R = 2 (reads survive on the replicas)", () => {
    const r = ok(analyze(model([client(), sql("db", 2)], [edge("client", "db")])));
    expect(r.spofs).toEqual([{ nodeId: "db", part: "primary", affected: [{ clientId: "client", class: "writes" }] }]);
  });

  it("an already-killed primary isn't a candidate", () => {
    const r = ok(analyze(model([client(), sql("db", 2, { primaryKilled: true })], [edge("client", "db")])));
    expect(r.spofs).toEqual([]);
  });

  it("D19c: a worker behind a queue is never a SPOF; the queue is (publishing fails)", () => {
    const r = ok(
      analyze(model([client(), node("queue", "queue"), node("worker", "worker")], [edge("client", "queue"), edge("queue", "worker")])),
    );
    expect(r.spofs).toEqual([{ nodeId: "queue", part: "node", affected: both() }]);
  });

  it("DNS is always a candidate: a single DNS is a SPOF (single-provider assumption, D7)", () => {
    const r = ok(
      analyze(model([client(), { id: "dns", type: "dns", params: {} }, node("api", "api", 2)], [edge("client", "dns"), edge("dns", "api")])),
    );
    expect(r.spofs.map((s) => s.nodeId)).toEqual(["dns"]);
  });

  it("only classes a client actually sends count, listed by client id then reads before writes", () => {
    const r = ok(
      analyze(model([client("web"), client("reader", 1), node("api", "api", 1)], [edge("web", "api"), edge("reader", "api")])),
    );
    expect(r.spofs).toEqual([
      { nodeId: "api", part: "node", affected: [{ clientId: "reader", class: "reads" }, ...both("web")] },
    ]);
  });
});
