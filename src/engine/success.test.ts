import { describe, expect, it } from "vitest";
import { forwardPass } from "./forward";
import { topoOrder } from "./order";
import { successPass } from "./success";
import type { Edge } from "./types";

const e = (source: string, target: string, ratio = 1): Edge => ({ id: `${source}->${target}`, source, target, ratio });

/** Client (100 rps, 80/20) → API → DB, with the given capacities and API → DB ratio. */
function skeleton(apiCap: number, dbCap: number, ratio = 1) {
  const capacity = { client: Infinity, api: apiCap, db: dbCap };
  const edges = [e("client", "api"), e("api", "db", ratio)];
  const { order } = topoOrder(Object.keys(capacity), edges);
  const fwd = forwardPass(order, capacity, edges, { client: { reads: 80, writes: 20 } });
  return successPass(order, fwd.nodes, edges);
}

describe("D2 successPass", () => {
  it("healthy chain ⇒ everything succeeds", () => {
    const s = skeleton(1000, 1000);
    expect(s.client).toEqual({ reads: 1, writes: 1 });
    expect(s.db).toEqual({ reads: 1, writes: 1 });
  });

  it("leaf: s = 1 − d (DB drops 20%)", () => {
    expect(skeleton(1000, 80).db!.reads).toBeCloseTo(0.8);
  });

  it("chain: API (d = 0) → DB (d = 0.2) ⇒ s_API = 0.8, and the client sees 0.8", () => {
    const s = skeleton(1000, 80);
    expect(s.api!.reads).toBeCloseTo(0.8);
    expect(s.client!.reads).toBeCloseTo(0.8);
  });

  it("fan-out: ratio 3, s_DB = 0.9 ⇒ s_API = 0.9³ = 0.729", () => {
    // DB offered 300, capacity 270 ⇒ d = 0.1
    expect(skeleton(1000, 270, 3).api!.reads).toBeCloseTo(0.729);
  });

  it("drops compound: API d = 0.5, DB d = 0.2 ⇒ client 0.4", () => {
    // API accepts 50 of 100; DB gets 50, capacity 40 ⇒ d = 0.2
    expect(skeleton(50, 40).client!.reads).toBeCloseTo(0.4);
  });

  it("down DB (capacity 0) ⇒ client success 0", () => {
    expect(skeleton(1000, 0).client).toEqual({ reads: 0, writes: 0 });
  });

  it("ratio 0 to a down node ⇒ no calls, no failure (s⁰ = 1)", () => {
    expect(skeleton(1000, 0, 0).api).toEqual({ reads: 1, writes: 1 });
  });

  it("reads and writes are both computed", () => {
    const s = skeleton(1000, 80);
    expect(s.api!.writes).toBeCloseTo(0.8);
  });
});
