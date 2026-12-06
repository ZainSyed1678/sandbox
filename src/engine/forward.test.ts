import { describe, expect, it } from "vitest";
import { forwardPass } from "./forward";
import { topoOrder } from "./order";
import type { Edge, Flow } from "./types";

const flow = (reads: number, writes: number): Flow => ({ reads, writes });
const e = (source: string, target: string, ratio = 1): Edge => ({ id: `${source}->${target}`, source, target, ratio });

/** Runs Kahn + forward pass. Clients have unlimited capacity. */
function run(capacity: Record<string, number>, edges: Edge[], demand: Record<string, Flow>) {
  const { order } = topoOrder(Object.keys(capacity), edges);
  return forwardPass(order, capacity, edges, demand);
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
    expect(r.edges["api->db"]).toEqual(flow(80, 20));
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
      offeredLoad: 0,
      utilization: 0,
    });
  });

  it("a node nobody sends traffic to is idle", () => {
    const r = run({ client: Infinity, api: 1000, orphan: 1000 }, [e("client", "api")], { client: flow(80, 20) });
    expect(r.nodes.orphan!.offered).toEqual(flow(0, 0));
  });
});
