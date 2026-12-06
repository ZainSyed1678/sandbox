import { describe, expect, it } from "vitest";
import { forwardPass } from "./forward";
import { topoOrder } from "./order";
import { ratiosFor, type RoleSpec } from "./test-helpers";
import type { Carries, Edge, Flow } from "./types";

const flow = (reads: number, writes: number): Flow => ({ reads, writes });
const e = (source: string, target: string, ratio = 1, carries: Carries = "both"): Edge => ({
  id: `${source}->${target}`,
  source,
  target,
  ratio,
  carries,
});

/** Runs Kahn + forward pass. Clients have unlimited capacity. */
function run(
  capacity: Record<string, number>,
  edges: Edge[],
  demand: Record<string, Flow>,
  spec: RoleSpec = {},
) {
  const { order } = topoOrder(Object.keys(capacity), edges);
  return forwardPass(order, capacity, edges, ratiosFor(Object.keys(capacity), edges, spec), demand);
}

const skeleton = (apiCap: number, dbCap: number, ratio = 1) =>
  run(
    { client: Infinity, api: apiCap, db: dbCap },
    [e("client", "api"), e("api", "db", ratio)],
    { client: flow(80, 20) },
  );

describe("D1/D2 forwardPass", () => {
  it("pass-through chain: every node receives 80 r / 20 w", () => {
    const r = skeleton(1000, 1000);
    expect(r.nodes.api!.offered).toEqual(flow(80, 20));
    expect(r.nodes.db!.offered).toEqual(flow(80, 20));
    expect(r.edges["api->db"]!.traffic).toEqual(flow(80, 20));
  });

  it("clients accept everything: no drops, finite zero load", () => {
    const c = skeleton(1000, 1000).nodes.client!;
    expect(c.accepted).toEqual(flow(80, 20));
    expect(c.dropFraction).toBe(0);
    expect(c.offeredLoad).toBe(0);
    expect(c.utilization).toBe(0);
  });

  it("propagates accepted, not offered: API capacity 50 ⇒ DB receives 50", () => {
    const r = skeleton(50, 1000);
    expect(r.nodes.api!.dropFraction).toBeCloseTo(0.5);
    expect(r.nodes.db!.offered.reads).toBeCloseTo(40);
    expect(r.nodes.db!.offered.writes).toBeCloseTo(10);
  });

  it("fan-out multiplier: API → DB ratio 3 ⇒ DB receives 3× API accepted", () => {
    expect(skeleton(1000, 1000, 3).nodes.db!.offered).toEqual(flow(240, 60));
  });

  it("downstream overload: DB capacity 200 with 300 offered ⇒ d = 1/3", () => {
    const db = skeleton(1000, 200, 3).nodes.db!;
    expect(db.offeredLoad).toBeCloseTo(1.5);
    expect(db.dropFraction).toBeCloseTo(1 / 3);
    expect(db.accepted.reads).toBeCloseTo(160);
  });

  it("fan-in: two clients into one API add up", () => {
    const r = run(
      { a: Infinity, b: Infinity, api: 1000 },
      [e("a", "api"), e("b", "api")],
      { a: flow(80, 20), b: flow(30, 10) },
    );
    expect(r.nodes.api!.offered).toEqual(flow(110, 30));
  });

  it("zero demand ⇒ every node idle, no NaN", () => {
    const r = run({ client: Infinity, api: 1000 }, [e("client", "api")], { client: flow(0, 0) });
    expect(r.nodes.api).toEqual({
      status: "idle",
      offered: flow(0, 0),
      accepted: flow(0, 0),
      dropFraction: 0,
      classDrop: { reads: 0, writes: 0 },
      offeredLoad: 0,
      utilization: 0,
    });
  });

  it("a node nobody sends traffic to is idle", () => {
    const r = run({ client: Infinity, api: 1000, orphan: 1000 }, [e("client", "api")], { client: flow(80, 20) });
    expect(r.nodes.orphan!.offered).toEqual(flow(0, 0));
  });
});

describe("D1/D5 forwardPass with effective ratios", () => {
  const lbGraph = (edges: Edge[]) =>
    run({ client: Infinity, lb: 1e9, a: 1e9, b: 1e9, c: 1e9 }, [e("client", "lb"), ...edges], { client: flow(90, 30) }, { lb: ["lb"] });

  it("LB even split: 3 targets each receive ⅓", () => {
    const r = lbGraph([e("lb", "a"), e("lb", "b"), e("lb", "c")]);
    for (const id of ["a", "b", "c"]) {
      expect(r.nodes[id]!.offered.reads).toBeCloseTo(30);
      expect(r.nodes[id]!.offered.writes).toBeCloseTo(10);
    }
  });

  it("per-class LB: a takes both, b reads only ⇒ reads ½ / ½, writes all to a", () => {
    const r = lbGraph([e("lb", "a"), e("lb", "b", 1, "reads")]);
    expect(r.nodes.a!.offered).toEqual(flow(45, 30));
    expect(r.nodes.b!.offered).toEqual(flow(45, 0));
  });

  it("carries: reads ⇒ the target receives no writes", () => {
    const r = run(
      { client: Infinity, api: 1e9, cache: 1e9 },
      [e("client", "api"), e("api", "cache", 1, "reads")],
      { client: flow(80, 20) },
    );
    expect(r.nodes.cache!.offered).toEqual(flow(80, 0));
  });

  it("edge result reports traffic, effective ratio and per-class status", () => {
    const r = lbGraph([e("lb", "a", 2), e("lb", "b", 1, "reads")]);
    expect(r.edges["lb->a"]).toEqual({
      traffic: { reads: 60, writes: 30 },
      effectiveRatio: { reads: 2 / 3, writes: 1 },
      status: { reads: "active", writes: "active" },
    });
    expect(r.edges["lb->b"]!.status).toEqual({ reads: "active", writes: "filtered" });
  });

  it("status idle: class is carried but no traffic flows", () => {
    const r = run({ client: Infinity, api: 1e9 }, [e("client", "api")], { client: flow(0, 0) });
    expect(r.edges["client->api"]!.status).toEqual({ reads: "idle", writes: "idle" });
  });

  it("D1 cache: 80 r / 20 w, hit 0.9 ⇒ cache takes all 100; downstream gets 8 r / 20 w", () => {
    const r = run(
      { client: Infinity, cache: 1e9, db: 1e9 },
      [e("client", "cache"), e("cache", "db")],
      { client: flow(80, 20) },
      { cache: { cache: 0.9 } },
    );
    expect(r.nodes.cache!.offered).toEqual(flow(80, 20)); // writes count against cache capacity too
    expect(r.nodes.db!.offered.reads).toBeCloseTo(8);
    expect(r.nodes.db!.offered.writes).toBeCloseTo(20);
  });

  it("D15: 90 messages into a queue with 3 workers ⇒ each worker receives 30", () => {
    const r = run(
      { client: Infinity, queue: 1e9, w1: 1e9, w2: 1e9, w3: 1e9 },
      [e("client", "queue"), e("queue", "w1"), e("queue", "w2"), e("queue", "w3")],
      { client: flow(0, 90) },
      { queue: ["queue"] },
    );
    for (const id of ["w1", "w2", "w3"]) expect(r.nodes[id]!.offered.writes).toBeCloseTo(30);
  });

  it("D16: an ordinary node drops both classes at its drop fraction (classDrop)", () => {
    const r = run({ client: Infinity, api: 50 }, [e("client", "api")], { client: flow(80, 20) });
    expect(r.nodes.api!.dropFraction).toBeCloseTo(0.5);
    expect(r.nodes.api!.classDrop).toEqual({ reads: r.nodes.api!.dropFraction, writes: r.nodes.api!.dropFraction });
  });
});

