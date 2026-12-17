// D38(c, f): the design generator's six checks. Every figure is hand-calculated in D38(f).
import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { Model } from "../engine/types";
import { parseDocument } from "../store/document";
import asyncDesign from "../templates/async.json";
import { checkDraft, type CheckName, type CheckResult, type Wanted } from "./checks";

const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const part = (id: string, type: string, instances: number, size: string) => ({ id, type, params: { instances, size } });
const db = (size: string, readReplicas = 0, failover = false) => ({
  id: "db1",
  type: "sql",
  params: { size, readReplicas, replicationCost: 1, ...(failover ? { failover: true } : {}) },
});
const edge = (source: string, target: string, i: number) => ({ id: `e${i}`, source, target, ratio: 1, carries: "both" });
const design = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 4000, hopMs: 1, fastFailMs: 1 }, nodes: [client, ...nodes], edges }) as Model;

/** client1 → api1 → db1 (D38f "Small"). */
const small = (apiInstances = 1, apiSize = "M", dbSize = "S") =>
  design([part("api1", "api", apiInstances, apiSize), db(dbSize)], [edge("client1", "api1", 1), edge("api1", "db1", 2)]);

/** client1 → lb1 → api1, api2 → db1 (D38f "Highly available"). */
const available = ({ lb = 2, api = "S", replicas = 1, failover = true } = {}) =>
  design(
    [part("lb1", "lb", lb, "S"), part("api1", "api", 1, api), part("api2", "api", 1, api), db("S", replicas, failover)],
    [edge("client1", "lb1", 1), edge("lb1", "api1", 2), edge("lb1", "api2", 3), edge("api1", "db1", 4), edge("api2", "db1", 5)],
  );

const at = (users: number, more: Partial<Wanted> = {}): Wanted => ({ users, highAvailability: false, ...more });
const named = (model: Model, wanted: Wanted) =>
  Object.fromEntries(checkDraft(model, wanted).map((c) => [c.name, c])) as Record<CheckName, CheckResult>;

describe("the six checks (D38c)", () => {
  it("always returns the six checks in order", () => {
    expect(checkDraft(small(), at(4000)).map((c) => c.name)).toEqual(["loads", "works", "keepsUp", "noSpof", "budget", "notOversized"]);
  });

  it("Small at 4,000 users passes: 100%, $200, nothing smaller still works", () => {
    const c = named(small(), at(4000));
    expect(c.loads.state).toBe("pass");
    expect(c.works).toMatchObject({ state: "pass", detail: "100% succeed at 4,000 users." });
    expect(c.keepsUp.state).toBe("pass");
    expect(c.noSpof).toMatchObject({ state: "skipped", detail: "High availability wasn't asked for." });
    expect(c.budget).toMatchObject({ state: "skipped", detail: "No budget was given." });
    expect(c.notOversized.state).toBe("pass"); // api1 at S: 62%; db1 already S; nothing has 2 instances
  });

  it("works: Small at 6,000 users fails at 83%", () => {
    const c = named(small(), at(6000));
    expect(c.works).toMatchObject({ state: "fail", detail: "83% succeed at 6,000 users." });
    expect(c.notOversized).toMatchObject({ state: "skipped", detail: "Not checked until the other checks pass." });
  });

  it("noSpof: Small with high availability names api1 and db1's primary", () => {
    expect(named(small(), at(4000, { highAvailability: true })).noSpof).toMatchObject({
      state: "fail",
      detail: "api1 and db1's primary are single points of failure.",
    });
  });

  it("budget: Small passes $200, fails $150", () => {
    expect(named(small(), at(4000, { budget: 200 })).budget.state).toBe("pass");
    expect(named(small(), at(4000, { budget: 150 })).budget).toMatchObject({ state: "fail", detail: "It costs $200 a month." });
  });

  it("Highly available passes every check at $340", () => {
    const c = named(available(), at(4000, { highAvailability: true, budget: 340 }));
    expect(Object.values(c).map((x) => x.state)).toEqual(["pass", "pass", "pass", "pass", "pass", "pass"]);
    expect(c.budget.detail).toBe("It costs $340 a month.");
  });

  it("noSpof: lb1 alone, no failover, or no replica each make a SPOF", () => {
    const ha = at(4000, { highAvailability: true });
    expect(named(available({ lb: 1 }), ha).noSpof.detail).toBe("lb1 is a single point of failure.");
    expect(named(available({ failover: false }), ha).noSpof.detail).toBe("db1's primary is a single point of failure.");
    expect(named(available({ replicas: 0 }), ha).noSpof.detail).toBe("db1's primary is a single point of failure.");
  });

  it("budget: Highly available fails $300", () => {
    expect(named(available(), at(4000, { highAvailability: true, budget: 300 })).budget).toMatchObject({ state: "fail", detail: "It costs $340 a month." });
  });

  it("keepsUp: the Async template at 9,000 users has a growing backlog", () => {
    const parsed = parseDocument(JSON.stringify(asyncDesign));
    if (!parsed.ok) throw new Error("the Async template doesn't load");
    const c = named(parsed.doc.model, at(9000));
    expect(c.works.state).toBe("pass"); // users still succeed (D15b)
    expect(c.keepsUp).toMatchObject({ state: "fail", detail: "worker1's backlog grows by 80 msg/s." });
  });
});

describe("loads (D38c 1)", () => {
  it("an LB with no targets isn't finished, and nothing else is checked", () => {
    const c = checkDraft(design([part("lb1", "lb", 1, "M")], [edge("client1", "lb1", 1)]), at(4000));
    expect(c[0]).toMatchObject({ name: "loads", state: "fail" });
    expect(c[0]!.detail).toMatch(/^The design isn't finished: Load balancer "lb1" has no targets/);
    expect(c.slice(1).map((x) => [x.state, x.detail])).toEqual(Array(5).fill(["skipped", "Not checked: the design doesn't load."]));
  });

  it("an invalid design lists every engine error", () => {
    // Two problems at once: an LB whose weights are all 0, and an edge out of a store (which also makes a cycle).
    const model = design(
      [part("lb1", "lb", 1, "M"), part("api1", "api", 1, "M"), db("S")],
      [edge("client1", "lb1", 1), { ...edge("lb1", "api1", 2), ratio: 0 }, edge("api1", "db1", 3), edge("db1", "api1", 4)],
    );
    const r = analyze(model);
    if (r.status !== "invalid") throw new Error("expected an invalid design");
    const errors = r.errors.map((e) => e.message);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(checkDraft(model, at(4000))[0]).toMatchObject({ state: "fail", detail: errors.join(" ") });
  });
});

describe("not oversized (D38c 6)", () => {
  it("one instance fewer still passes (and so does 2 × S: 400 ÷ 500 = 80%)", () => {
    expect(named(small(2), at(4000)).notOversized).toMatchObject({
      state: "fail",
      detail: "api1 would still pass with 1 instance. api1 would still pass at size S.",
    });
  });

  it("one size smaller still passes", () => {
    expect(named(small(1, "M", "M"), at(4000)).notOversized).toMatchObject({ state: "fail", detail: "db1 would still pass at size S." });
  });

  it("names every part that could shrink, by id", () => {
    expect(named(available({ api: "M" }), at(4000, { highAvailability: true })).notOversized.detail).toBe(
      "api1 would still pass at size S. api2 would still pass at size S.",
    );
  });

  it("one replica fewer still passes once high availability isn't needed", () => {
    expect(named(available(), at(4000)).notOversized.detail).toBe("db1 would still pass with no replicas. lb1 would still pass with 1 instance.");
  });

  it("a shrink that breaks high availability doesn't count", () => {
    expect(named(available(), at(4000, { highAvailability: true })).notOversized.state).toBe("pass");
  });

  it("a shrink that breaks the budget-free checks doesn't count: api1 at S drops to 62%", () => {
    expect(named(small(), at(4000)).notOversized.detail).toBe("Nothing could be smaller and still pass.");
  });
});
