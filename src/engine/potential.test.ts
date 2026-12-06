import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import type { AnalysisResult, Result } from "./types";

// D10a / D19a: the unconstrained pass. "Potential" = what a node would receive if nothing upstream dropped.
// Registry: api S = 250 rps/instance, M = 500; sql S = 500, M = 1,000 ops/s; lb M = 10,000.

function ok(r: Result): AnalysisResult {
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return r;
}
const edge = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1 });
const client = (id: string, readRatio = 0.8) => ({ id, type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio } });
const total = (f: { reads: number; writes: number }) => f.reads + f.writes;

/** 10,000 users ⇒ 1,000 rps → api (2 × S = 500) → db (S = 500). */
function chain(apiKilled = false) {
  return {
    settings: { totalUsers: 10_000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      client("client"),
      { id: "api", type: "api", params: { instances: 2, size: "S" }, killed: apiKilled },
      { id: "db", type: "sql", params: { size: "S" } },
    ],
    edges: [edge("client", "api"), edge("api", "db")],
  };
}

describe("D10a/D19a potential demand", () => {
  it("API at 200% hides the DB: DB receives 500 now, would receive 1,000 (200%) if the API kept up", () => {
    const r = ok(analyze(chain()));
    expect(r.nodes.api!.offeredLoad).toBeCloseTo(2);
    expect(total(r.nodes.api!.potential.demand)).toBeCloseTo(1000);
    expect(r.nodes.api!.potential.offeredLoad).toBeCloseTo(2);
    expect(total(r.nodes.db!.offered)).toBeCloseTo(500);
    expect(r.nodes.db!.offeredLoad).toBeCloseTo(1);
    expect(total(r.nodes.db!.potential.demand)).toBeCloseTo(1000);
    expect(r.nodes.db!.potential.offeredLoad).toBeCloseTo(2);
    expect(r.nodes.db!.pools!.primary.potential.offeredLoad).toBeCloseTo(2);
  });

  it("unlimited-capacity nodes (client, DNS) have potential load 0, never ∞", () => {
    const m = chain();
    m.nodes.push({ id: "dns", type: "dns", params: {} } as never);
    m.edges = [edge("client", "dns"), edge("dns", "api"), edge("api", "db")];
    const r = ok(analyze(m));
    expect(r.nodes.client!.potential.offeredLoad).toBe(0);
    expect(r.nodes.dns!.potential.offeredLoad).toBe(0);
    expect(total(r.nodes.dns!.potential.demand)).toBeCloseTo(1000);
  });

  it("kills still apply: a killed API has demand but load null (no capacity), and nothing passes it", () => {
    const r = ok(analyze(chain(true)));
    expect(total(r.nodes.api!.potential.demand)).toBeCloseTo(1000);
    expect(r.nodes.api!.potential.offeredLoad).toBeNull();
    expect(total(r.nodes.db!.potential.demand)).toBe(0);
  });

  it("potential is conditional on failures: kill API1 of 2 behind an LB ⇒ API2's potential demand doubles", () => {
    const model = (api1Killed: boolean) => ({
      settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        client("client"),
        { id: "lb", type: "lb", params: { instances: 1, size: "M" } },
        { id: "api1", type: "api", params: { instances: 1, size: "M" }, killed: api1Killed },
        { id: "api2", type: "api", params: { instances: 1, size: "M" } },
      ],
      edges: [edge("client", "lb"), edge("lb", "api1"), edge("lb", "api2")],
    });
    expect(total(ok(analyze(model(false))).nodes.api2!.potential.demand)).toBeCloseTo(50);
    expect(total(ok(analyze(model(true))).nodes.api2!.potential.demand)).toBeCloseTo(100);
  });

  it("SQL replicas: potential replication uses unconstrained writes, even when the primary drops writes", () => {
    // 2,000 rps (400 r / 1,600 w) → sql M, R = 2, cost 0.5. Primary accepts 1,000 of 1,600 now.
    const r = ok(
      analyze({
        settings: { totalUsers: 20_000, hopMs: 1, fastFailMs: 1 },
        nodes: [client("client", 0.2), { id: "db", type: "sql", params: { size: "M", readReplicas: 2, replicationCost: 0.5 } }],
        edges: [edge("client", "db")],
      }),
    );
    const { primary, replicas } = r.nodes.db!.pools!;
    expect(replicas!.offered.writes).toBeCloseTo(1000); // current: 1,000 accepted × 0.5 × 2
    expect(replicas!.potential.demand.writes).toBeCloseTo(1600); // potential: 1,600 × 0.5 × 2
    expect(replicas!.potential.offeredLoad).toBeCloseTo(1); // (400 + 1,600) / 2,000
    expect(primary.potential.offeredLoad).toBeCloseTo(1.6);
    expect(r.nodes.db!.potential.offeredLoad).toBeCloseTo(1.6); // the higher pool
  });
});
