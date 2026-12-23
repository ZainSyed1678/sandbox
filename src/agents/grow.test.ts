// D38(r): code grows a draft that is too small for its traffic. Figures hand-calculated in D38(r).
import { describe, expect, it } from "vitest";
import type { Model } from "../engine/types";
import { checkDraft, type Wanted } from "./checks";
import { grow, refusals } from "./grow";
import { shrink } from "./shrink";

const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const part = (id: string, type: string, instances: number, size: string) => ({ id, type, params: { instances, size } });
const db = (id: string, size: string, more: object = {}) => ({ id, type: "sql", params: { size, readReplicas: 0, replicationCost: 1, ...more } });
const ext = { id: "ext1", type: "external", params: { limit: 100, latencyMs: 200, monthlyUsd: 0 } };
const edge = (source: string, target: string, carries = "both", ratio = 1) => ({ id: `${source}-${target}`, source, target, ratio, carries });
const design = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 1, hopMs: 1, fastFailMs: 1 }, nodes: [client, ...nodes], edges }) as Model;
const at = (users: number, more: Partial<Wanted> = {}): Wanted => ({ users, highAvailability: false, ...more });
const small = () => design([part("api1", "api", 1, "M"), db("db1", "S")], [edge("client1", "api1"), edge("api1", "db1")]);
const params = (m: Model, id: string) => m.nodes.find((n) => n.id === id)!.params;
const states = (m: Model, w: Wanted) => Object.fromEntries(checkDraft(m, w).map((c) => [c.name, c.state]));

describe("growing a draft (D38r)", () => {
  it("Small at 6,000 users: api1 to 2 instances, db1 to M ⇒ passes at $400, nothing to shrink", () => {
    const g = grow(small(), at(6000));
    expect(g.steps).toEqual(["api1: 1 instance → 2", "db1: S → M"]);
    expect(shrink(g.model, at(6000)).steps).toEqual([]);
    expect(checkDraft(g.model, at(6000, { budget: 400 })).every((c) => c.state !== "fail")).toBe(true);
  });

  it("a draft that already works isn't grown", () => {
    expect(grow(small(), at(4000))).toEqual({ model: small(), steps: [] });
  });

  it("Sensors: one pass sizes api1 for the full 12,000 a second; then the shards it doesn't need go ⇒ $3,320", () => {
    // D38(v) needs the data read: cache1 (S, $40) answers all 9,600 reads, so each database still gets its 1,200 writes.
    const hot = { id: "cache1", type: "cache", params: { instances: 1, size: "S", hitRate: 1 } };
    const m = design(
      [part("lb1", "lb", 1, "L"), part("api1", "api", 2, "M"), hot, db("sql1", "L", { shards: 2 }), db("sql2", "L", { shards: 2 })],
      [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "sql1", "reads"), edge("api1", "sql1", "writes", 0.5), edge("api1", "sql2", "writes", 0.5)],
    );
    const g = grow(m, at(120000));
    expect(g.steps).toEqual(["api1: 2 instances → 24"]);
    const s = shrink(g.model, at(120000, { budget: 3320 }));
    expect(s.steps).toEqual(["sql1: 2 shards → 1", "sql2: 2 shards → 1"]);
    expect(states(s.model, at(120000, { budget: 3320 }))).toMatchObject({ works: "pass", budget: "pass", notOversized: "pass" });
  });

  it("budget-docs: the parts work once grown, and only the budget fails: $1,060", () => {
    const m = design(
      [part("lb1", "lb", 1, "S"), part("api1", "api", 1, "M"), { id: "cache1", type: "cache", params: { instances: 1, size: "S", hitRate: 0.8 } }, db("sql1", "M")],
      [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "sql1", "reads"), edge("api1", "sql1", "writes")],
    );
    const g = grow(m, at(30000, { budget: 500 }));
    expect(g.steps).toEqual(["api1: 1 instance → 6", "sql1: M → L"]);
    expect(checkDraft(g.model, at(30000, { budget: 500 })).filter((c) => c.state === "fail")).toEqual([{ name: "budget", state: "fail", detail: "It costs $1,060 a month." }]);
  });

  it("writes past the largest database get shards: 2,400 a second on L ⇒ 2", () => {
    const m = design([part("api1", "api", 12, "L"), db("db1", "L")], [edge("client1", "api1"), edge("api1", "db1", "writes")]);
    expect(grow(m, at(120000)).steps).toEqual(["db1: 1 shard → 2"]);
  });

  it("never takes away a replica the model asked for: high availability needs it", () => {
    // 1,000 a second (800 r, 200 w) on S with one replica: D21 alone would answer M with none.
    const m = design([part("lb1", "lb", 2, "S"), part("api1", "api", 2, "L"), db("db1", "S", { readReplicas: 1, failover: true })], [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "db1")]);
    const g = grow(m, at(10000, { highAvailability: true }));
    expect(g.steps).toEqual(["db1: S → M"]);
    expect(params(g.model, "db1")).toMatchObject({ size: "M", readReplicas: 1, failover: true });
    expect(states(g.model, at(10000, { highAvailability: true }))).toMatchObject({ works: "pass", noSpof: "pass" });
  });

  it("a worker that can't keep up grows, though users already succeed", () => {
    const m = design([part("api1", "api", 2, "M"), db("db1", "M"), part("queue1", "queue", 1, "S"), part("worker1", "worker", 1, "M")], [edge("client1", "api1"), edge("api1", "db1"), edge("api1", "queue1", "writes"), edge("queue1", "worker1")]);
    expect(grow(m, at(6000)).steps).toEqual(["worker1: 1 instance → 2"]);
  });

  it("an outside service and a rate limiter keep their limits", () => {
    const m = design([{ id: "limiter1", type: "limiter", params: { limit: 1000, latencyMs: 1, monthlyUsd: 20 } }, part("api1", "api", 2, "L"), ext], [edge("client1", "limiter1"), edge("limiter1", "api1"), edge("api1", "ext1")]);
    expect(grow(m, at(20000))).toEqual({ model: m, steps: [] });
  });

  it("an unfinished design is left alone, and the given model is never changed", () => {
    const open = design([part("lb1", "lb", 1, "S")], [edge("client1", "lb1")]);
    expect(grow(open, at(6000))).toEqual({ model: open, steps: [] });
    const before = small();
    grow(before, at(6000));
    expect(before).toEqual(small());
  });
});

describe("calls an outside service refuses (D38r, the user's choice: warn, don't fail)", () => {
  const paid = (ratio: number) =>
    design([part("api1", "api", 2, "M"), db("db1", "M"), part("queue1", "queue", 1, "S"), part("worker1", "worker", 2, "M"), ext], [edge("client1", "api1"), edge("api1", "db1"), edge("api1", "queue1", "writes", ratio), edge("queue1", "worker1"), edge("worker1", "ext1")]);
  it("120 calls against 100: a warning, and every check still passes the users", () => {
    expect(refusals(paid(1), 6000)).toEqual(["ext1 refuses 20 calls a second: it allows 100."]);
    expect(states(paid(1), at(6000))).toMatchObject({ works: "pass", keepsUp: "pass" });
  });
  it("within the limit: none", () => {
    expect(refusals(paid(0.5), 6000)).toEqual([]);
  });
});
