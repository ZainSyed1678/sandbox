import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Result } from "./types";

// D10b / D19a-b: current and potential bottlenecks.
// Registry: api S = 250 rps/instance, M = 500; sql S = 500, M = 1,000 ops/s.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const edge = (source: string, target: string, ratio = 1) => ({ id: `${source}->${target}`, source, target, ratio });
const client = { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const api = (id: string, instances = 1, size = "M", extra = {}) => ({ id, type: "api", params: { instances, size }, ...extra });
const model = (totalUsers: number, nodes: object[], edges: object[]) => ({
  settings: { totalUsers, hopMs: 1, fastFailMs: 1 },
  nodes: [client, ...nodes],
  edges,
});

describe("D10b bottlenecks", () => {
  it("hidden bottleneck: API at 200% masks the DB; current = API (200%), potential = DB (300%)", () => {
    // 1,000 rps → api (2 × S = 500) → db (S = 500), 1.5 queries per request.
    // Current: api 2.0; db receives 500 × 1.5 = 750 ⇒ 1.5.  Potential: db 1,500 / 500 = 3.0.
    const r = ok(
      analyze(model(10_000, [api("api", 2, "S"), { id: "db", type: "sql", params: { size: "S" } }], [edge("client", "api"), edge("api", "db", 1.5)])),
    );
    expect(r.bottlenecks.current).toEqual({ nodeId: "api", pool: null, offeredLoad: expect.closeTo(2) });
    expect(r.bottlenecks.potential).toEqual({ nodeId: "db", pool: "primary", offeredLoad: expect.closeTo(3) });
    expect(r.warnings).toMatchObject([{ code: "HIDDEN_BOTTLENECK", severity: "warning", nodeIds: ["db", "api"] }]);
    expect(r.warnings[0]!.message).toContain("300%");
  });

  it("nothing masked ⇒ current equals potential, no warning", () => {
    // 100 rps: api 100/500 = 0.2, db 100/1000 = 0.1.
    const r = ok(analyze(model(1000, [api("api"), { id: "db", type: "sql", params: { size: "M" } }], [edge("client", "api"), edge("api", "db")])));
    expect(r.bottlenecks.current).toEqual(r.bottlenecks.potential);
    expect(r.bottlenecks.current!.nodeId).toBe("api");
    expect(r.warnings).toEqual([]);
  });

  it("tie: equal load ⇒ the upstream node wins (it masks what's behind it)", () => {
    const r = ok(analyze(model(1000, [api("b"), api("a")], [edge("client", "b"), edge("b", "a")])));
    expect(r.bottlenecks.current!.nodeId).toBe("b"); // b is upstream of a, although "a" < "b"
  });

  it("tie between parallel nodes ⇒ the lower id (Kahn already puts it first)", () => {
    const r = ok(analyze(model(1000, [api("z"), api("a")], [edge("client", "z"), edge("client", "a")])));
    expect(r.bottlenecks.current!.nodeId).toBe("a");
  });

  it("shuffled node and edge insertion order gives an identical result", () => {
    const nodes = [api("lb-ish"), api("x"), api("y"), { id: "db", type: "sql", params: { size: "S" } }];
    const edges = [edge("client", "lb-ish"), edge("lb-ish", "x"), edge("lb-ish", "y"), edge("x", "db"), edge("y", "db")];
    const a = analyze(model(1000, nodes, edges));
    const b = analyze({ ...model(1000, [...nodes].reverse(), [...edges].reverse()), nodes: [...[...nodes].reverse(), client] });
    expect(b).toEqual(a);
  });

  it("SQL pools rank separately: busy replicas ⇒ {db, replicas}; a killed primary is never a candidate", () => {
    // 1,000 rps (800 r / 200 w) → sql M, R = 1: primary 0.2, replicas (800 + 200) / 1,000 = 1.0.
    const sql = (extra = {}) => ({ id: "db", type: "sql", params: { size: "M", readReplicas: 1 }, ...extra });
    const r = ok(analyze(model(10_000, [sql()], [edge("client", "db")])));
    expect(r.bottlenecks.current).toEqual({ nodeId: "db", pool: "replicas", offeredLoad: expect.closeTo(1) });
    const killed = ok(analyze(model(10_000, [sql({ primaryKilled: true })], [edge("client", "db")])));
    expect(killed.bottlenecks.current!.pool).toBe("replicas");
    expect(killed.bottlenecks.potential!.pool).toBe("replicas");
  });

  it("D19b: a killed node is never a bottleneck, even though its load is 'no capacity'", () => {
    const r = ok(analyze(model(1000, [api("api", 1, "M", { killed: true }), api("next")], [edge("client", "api"), edge("api", "next")])));
    expect(r.bottlenecks).toEqual({ current: null, potential: null }); // "next" gets nothing
  });

  it("DNS and clients are never bottlenecks and DNS gets no recommendation; no demand ⇒ no bottleneck", () => {
    const withDns = ok(
      analyze(model(1000, [{ id: "dns", type: "dns", params: {} }, api("api")], [edge("client", "dns"), edge("dns", "api")])),
    );
    expect(withDns.bottlenecks.current!.nodeId).toBe("api");
    expect(withDns.nodes.dns!.recommendation).toBeUndefined(); // D7: no scaling advice for DNS
    expect(withDns.nodes.dns!.utilization).toBe(0);
    const idle = ok(analyze(model(0, [api("api")], [edge("client", "api")])));
    expect(idle.bottlenecks).toEqual({ current: null, potential: null });
  });
});
