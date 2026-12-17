// D38(l): code shrinks a draft to the smallest design that still passes checks 1–4. Figures hand-calculated in D38(l).
import { describe, expect, it } from "vitest";
import type { Model } from "../engine/types";
import { checkDraft, type Wanted } from "./checks";
import { shrink } from "./shrink";

const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const part = (id: string, type: string, instances: number, size: string) => ({ id, type, params: { instances, size } });
const db = (size: string, readReplicas = 0, failover = false) => ({
  id: "db1",
  type: "sql",
  params: { size, readReplicas, replicationCost: 1, ...(failover ? { failover: true } : {}) },
});
const edge = (source: string, target: string, i: number) => ({ id: `e${i}`, source, target, ratio: 1, carries: "both" });
const design = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 4000, hopMs: 1, fastFailMs: 1 }, nodes: [client, ...nodes], edges }) as Model;
const small = (apiInstances = 1, apiSize = "M", dbSize = "S") =>
  design([part("api1", "api", apiInstances, apiSize), db(dbSize)], [edge("client1", "api1", 1), edge("api1", "db1", 2)]);
const available = (api = "S") =>
  design(
    [part("lb1", "lb", 2, "S"), part("api1", "api", 1, api), part("api2", "api", 1, api), db("S", 1, true)],
    [edge("client1", "lb1", 1), edge("lb1", "api1", 2), edge("lb1", "api2", 3), edge("api1", "db1", 4), edge("api2", "db1", 5)],
  );
const at = (users: number, more: Partial<Wanted> = {}): Wanted => ({ users, highAvailability: false, ...more });
const params = (m: Model) => Object.fromEntries(m.nodes.map((n) => [n.id, n.params]));

describe("shrinking a draft (D38l)", () => {
  it("Small at 2 × M with db1 at M: the $100 tie goes to api1's instances, then db1 to S ⇒ $200", () => {
    const r = shrink(small(2, "M", "M"), at(4000));
    expect(r.steps).toEqual(["api1: 2 instances → 1", "db1: M → S"]);
    expect(params(r.model)).toEqual(params(small()));
  });

  it("an already minimal design is unchanged", () => {
    const r = shrink(small(), at(4000));
    expect(r.steps).toEqual([]);
    expect(r.model).toEqual(small());
  });

  it("a draft that fails 'works' isn't shrunk, even where a part is bigger than it needs", () => {
    // 6,000 users: api1 at M drops to 83%; db1 at L gets 500 and would fit at S.
    const r = shrink(small(1, "M", "L"), at(6000));
    expect(r.steps).toEqual([]);
    expect(r.model).toEqual(small(1, "M", "L"));
  });

  it("Highly available with both APIs at M ⇒ both to S, by id ⇒ $340, which now meets a $350 budget", () => {
    const wanted = at(4000, { highAvailability: true, budget: 350 });
    expect(checkDraft(available("M"), wanted).find((c) => c.name === "budget")!.state).toBe("fail");
    const r = shrink(available("M"), wanted);
    expect(r.steps).toEqual(["api1: M → S", "api2: M → S"]);
    expect(params(r.model)).toEqual(params(available()));
    expect(checkDraft(r.model, wanted).map((c) => c.state)).toEqual(["pass", "pass", "pass", "pass", "pass", "pass"]);
  });

  it("without high availability asked, the replica ($100) goes before lb1's second instance ($20) ⇒ $220", () => {
    const r = shrink(available(), at(4000));
    expect(r.steps).toEqual(["db1: 1 replica → 0", "lb1: 2 instances → 1"]);
    const c = checkDraft(r.model, at(4000, { budget: 220 }));
    expect(c.find((x) => x.name === "budget")).toMatchObject({ state: "pass", detail: "It costs $220 a month." });
    expect(c.find((x) => x.name === "notOversized")!.state).toBe("pass");
  });

  it("doesn't change the model it was given", () => {
    const before = small(2, "M", "M");
    const copy = structuredClone(before);
    shrink(before, at(4000));
    expect(before).toEqual(copy);
  });
});
