// D28: scenario goals graded on the engine's numbers. Golden values are hand-calculated in D28c (from D25c and D1–D10).
import { describe, expect, it } from "vitest";
import type { Edge, Model, ModelNode } from "../engine/types";
import { parseDocument, type SavedDocument } from "../store/document";
import { TEMPLATES } from "../templates";
import { analyseAt, checkGoal, goalText, gradeStep, validateScenario, type Check, type Scenario } from "./scenarios";

const docOf = (id: string): SavedDocument => {
  const parsed = parseDocument(JSON.stringify(TEMPLATES.find((t) => t.id === id)!.document));
  if (!parsed.ok) throw new Error(`template ${id} did not parse`);
  return parsed.doc;
};
const modelOf = (id: string): Model => docOf(id).model;
const grade = (id: string, check: Check) => checkGoal(modelOf(id), check);

describe("D28b success", () => {
  it("Monolith at 6,000: 5/6 ⇒ 83%, fails at least 99%", () => {
    expect(grade("monolith", { kind: "success", users: 6000, atLeast: 99 })).toEqual({ pass: false, detail: "83% succeed at 6,000 users." });
  });
  it("Monolith at 4,000: api1 80%, nothing dropped ⇒ 100%, passes", () => {
    expect(grade("monolith", { kind: "success", users: 4000, atLeast: 99 })).toEqual({ pass: true, detail: "100% succeed at 4,000 users." });
  });
  it("3-tier at 12,000: 13/15 = 86.67% shows 86%, so it passes 86 and fails 87", () => {
    expect(grade("three-tier", { kind: "success", users: 12000, atLeast: 86 }).pass).toBe(true);
    expect(grade("three-tier", { kind: "success", users: 12000, atLeast: 87 })).toEqual({ pass: false, detail: "86% succeed at 12,000 users." });
  });
  it("3-tier with api1 killed at 9,000: api2 and api3 at 90%, replicas 90% ⇒ 100%", () => {
    expect(grade("three-tier", { kind: "success", users: 9000, atLeast: 99, kill: ["api1"] })).toEqual({
      pass: true,
      detail: "100% succeed at 9,000 users with api1 down.",
    });
  });
  it("a kill id that isn't in the design fails", () => {
    expect(grade("three-tier", { kind: "success", users: 9000, atLeast: 99, kill: ["api9"] })).toEqual({ pass: false, detail: "api9 isn't in the design." });
  });
  it("the pad's own users and kills don't count", () => {
    const m = modelOf("three-tier");
    const messy: Model = {
      ...m,
      settings: { ...m.settings, totalUsers: 2000 },
      nodes: m.nodes.map((n) => (n.id === "api1" || n.id === "db1" ? ({ ...n, killed: true } as ModelNode) : n)),
    };
    expect(checkGoal(messy, { kind: "success", users: 12000, atLeast: 86 })).toEqual({ pass: true, detail: "86% succeed at 12,000 users." });
  });
  it("an invalid design fails every analysed goal", () => {
    const m = modelOf("monolith");
    const broken: Model = { ...m, edges: [...m.edges, { id: "db1->api1", source: "db1", target: "api1", ratio: 1, carries: "both" }] };
    expect(checkGoal(broken, { kind: "success", users: 1000, atLeast: 1 })).toEqual({ pass: false, detail: "The design has errors to fix first." });
  });
});

describe("D28b cost", () => {
  it("Monolith $300: passes at most 300, fails 299", () => {
    expect(grade("monolith", { kind: "cost", atMost: 300 })).toEqual({ pass: true, detail: "It costs $300 a month." });
    expect(grade("monolith", { kind: "cost", atMost: 299 }).pass).toBe(false);
  });
});

describe("D28b noSpof", () => {
  it("Monolith at 6,000: api1 and db1's primary", () => {
    expect(grade("monolith", { kind: "noSpof", users: 6000 })).toEqual({ pass: false, detail: "api1 and db1's primary are single points of failure." });
  });
  it("passes: client1 → lb1 (2 × M) → api1, api2 → nosql1 (2 × M)", () => {
    const M1 = { instances: 1, size: "M" as const };
    const M2 = { instances: 2, size: "M" as const };
    const nodes: ModelNode[] = [
      { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      { id: "lb1", type: "lb", params: M2 },
      { id: "api1", type: "api", params: M1 },
      { id: "api2", type: "api", params: M1 },
      { id: "nosql1", type: "nosql", params: M2 },
    ];
    const e = (s: string, t: string): Edge => ({ id: `${s}->${t}`, source: s, target: t, ratio: 1, carries: "both" });
    const model: Model = { settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 }, nodes, edges: [e("client1", "lb1"), e("lb1", "api1"), e("lb1", "api2"), e("api1", "nosql1"), e("api2", "nosql1")] };
    expect(checkGoal(model, { kind: "noSpof", users: 1000 })).toEqual({ pass: true, detail: "Nothing is a single point of failure." });
  });
});

describe("D28b noBacklog", () => {
  it("Async at 6,000: worker1 gets 120 msg/s and handles 100", () => {
    expect(grade("async", { kind: "noBacklog", users: 6000 })).toEqual({ pass: false, detail: "worker1's backlog grows by 20 msg/s." });
  });
  it("Async at 4,000: 80 msg/s ÷ 100 keeps up", () => {
    expect(grade("async", { kind: "noBacklog", users: 4000 })).toEqual({ pass: true, detail: "Every queue's consumers keep up." });
  });
});

describe("D28b uses", () => {
  it("3-tier has no cache; Read-heavy has cache1", () => {
    expect(grade("three-tier", { kind: "uses", type: "cache" })).toEqual({ pass: false, detail: "There is no cache in the design." });
    expect(grade("read-heavy", { kind: "uses", type: "cache" })).toEqual({ pass: true, detail: "cache1 is a cache." });
  });
});

describe("D28b goal sentences", () => {
  it("say what is asked, with formatted numbers", () => {
    expect(goalText({ kind: "success", users: 20000, atLeast: 99 })).toBe("At least 99% of requests succeed at 20,000 users");
    expect(goalText({ kind: "success", users: 9000, atLeast: 95, kill: ["api1", "api2"] })).toBe("At least 95% of requests succeed at 9,000 users with api1 and api2 down");
    expect(goalText({ kind: "cost", atMost: 800 })).toBe("Costs at most $800 a month");
    expect(goalText({ kind: "noSpof", users: 6000 })).toBe("No single point of failure at 6,000 users");
    expect(goalText({ kind: "noBacklog", users: 6000 })).toBe("No queue backlog grows at 6,000 users");
    expect(goalText({ kind: "uses", type: "api" })).toBe("The design has an API server");
  });
});

/** A small valid challenge built on the Monolith: scale it to 6,000 users. */
const challenge = (): Scenario => ({
  id: "scale-monolith",
  title: "Scale the monolith",
  kind: "challenge",
  brief: "6,000 users and one server.",
  start: TEMPLATES.find((t) => t.id === "monolith")!.document,
  solution: TEMPLATES.find((t) => t.id === "three-tier")!.document,
  steps: [{ title: "Keep up", instruction: "Make 99% succeed.", goals: [{ kind: "success", users: 6000, atLeast: 99 }], hints: ["Add servers."] }],
});

describe("D28a scenarios", () => {
  it("a step is done only when every goal passes", () => {
    const step = { title: "t", instruction: "i", hints: ["h"], goals: [{ kind: "success", users: 4000, atLeast: 99 }, { kind: "cost", atMost: 299 }] as Check[] };
    expect(gradeStep(modelOf("monolith"), step)).toEqual({
      done: false,
      results: [
        { goal: "At least 99% of requests succeed at 4,000 users", pass: true, detail: "100% succeed at 4,000 users." },
        { goal: "Costs at most $299 a month", pass: false, detail: "It costs $300 a month." },
      ],
    });
  });
  it("a valid scenario has no problems", () => {
    expect(validateScenario(challenge())).toEqual([]);
  });
  it("lists every problem in broken content", () => {
    const bad: Scenario = {
      ...challenge(),
      start: { version: 2 },
      steps: [
        { title: "a", instruction: "i", goals: [], hints: [] },
        { title: "b", instruction: "i", goals: [{ kind: "success", users: 0, atLeast: 101 }], hints: ["h"] },
      ],
    };
    expect(validateScenario(bad)).toEqual([
      "start: the document doesn't open (UNSUPPORTED_VERSION).",
      "A challenge has exactly one step; this has 2.",
      "Step 1 (a) has no goals.",
      "Step 1 (a) has no hints.",
      "Step 2 (b): users must be a whole number above 0.",
      "Step 2 (b): atLeast must be a whole percent from 1 to 100.",
    ]);
  });
});

describe("M21 sample scenarios (start fails, solution passes; hand-calculated)", () => {
  const model = (d: unknown) => {
    const parsed = parseDocument(JSON.stringify(d));
    if (!parsed.ok) throw new Error("did not parse");
    return parsed.doc.model;
  };
  it("every shipped scenario is valid content", async () => {
    const { SCENARIOS } = await import("./index");
    for (const s of SCENARIOS) expect(validateScenario(s), s.id).toEqual([]);
  });
  it("First steps: a lone client passes neither step; client1 → lb1 → api1, api2 at 1,000 users passes both (100 req/s; api2 alone 100 ÷ 500)", async () => {
    const s = (await import("./index")).SCENARIOS.find((x) => x.id === "first-steps")!;
    expect(s.kind).toBe("guided");
    for (const st of s.steps) expect(gradeStep(model(s.start), st).done, st.title).toBe(false);
    for (const st of s.steps) expect(gradeStep(model(s.solution), st).done, st.title).toBe(true);
  });
  it("Scale the monolith: start 83% at 6,000; solution api1 2 × M: 600 ÷ 1,000, db1 60%, 100%, $400 ≤ $800", async () => {
    const s = (await import("./index")).SCENARIOS.find((x) => x.id === "scale-monolith")!;
    expect(s.kind).toBe("challenge");
    expect(gradeStep(model(s.start), s.steps[0]!).results.map((r) => r.pass)).toEqual([false, true]);
    expect(gradeStep(model(s.solution), s.steps[0]!).results).toEqual([
      { goal: "At least 99% of requests succeed at 6,000 users", pass: true, detail: "100% succeed at 6,000 users." },
      { goal: "Costs at most $800 a month", pass: true, detail: "It costs $400 a month." },
    ]);
  });
});

describe("M22 scenarios (D28e, hand-calculated)", () => {
  const model = (d: unknown) => {
    const parsed = parseDocument(JSON.stringify(d));
    if (!parsed.ok) throw new Error("did not parse");
    return parsed.doc.model;
  };
  const find = async (id: string) => {
    const s = (await import("./index")).SCENARIOS.find((x) => x.id === id);
    if (!s) throw new Error(`no scenario ${id}`);
    return s;
  };
  it("six scenarios ship, both kinds, in menu order", async () => {
    const { SCENARIOS } = await import("./index");
    expect(SCENARIOS.map((s) => [s.id, s.kind])).toEqual([
      ["first-steps", "guided"],
      ["scale-monolith", "challenge"],
      ["too-many-readers", "guided"],
      ["cut-the-bill", "challenge"],
      ["backlog", "challenge"],
      ["flash-sale", "challenge"],
    ]);
  });
  it("Too many readers: start 50% at 20,000 with no cache; solution 100% at 20,000 and 40,000", async () => {
    const s = await find("too-many-readers");
    const [one, two] = [s.steps[0]!, s.steps[1]!];
    expect(gradeStep(model(s.start), one).results).toEqual([
      { goal: "The design has a cache", pass: false, detail: "There is no cache in the design." },
      { goal: "At least 99% of requests succeed at 20,000 users", pass: false, detail: "50% succeed at 20,000 users." },
    ]);
    expect(gradeStep(model(s.start), two).done).toBe(false);
    expect(gradeStep(model(s.solution), one).results.map((r) => [r.pass, r.detail])).toEqual([
      [true, "cache1 is a cache."],
      [true, "100% succeed at 20,000 users."],
    ]);
    expect(gradeStep(model(s.solution), two).results).toEqual([
      { goal: "At least 99% of requests succeed at 40,000 users", pass: true, detail: "100% succeed at 40,000 users." },
    ]);
  });
  it("Cut the bill: start survives api1 down but costs $1,840; solution $440", async () => {
    const s = await find("cut-the-bill");
    const step = s.steps[0]!;
    expect(gradeStep(model(s.start), step).results.map((r) => [r.pass, r.detail])).toEqual([
      [true, "100% succeed at 3,000 users with api1 down."],
      [false, "It costs $1,840 a month."],
    ]);
    expect(gradeStep(model(s.solution), step).results).toEqual([
      { goal: "At least 99% of requests succeed at 3,000 users with api1 down", pass: true, detail: "100% succeed at 3,000 users with api1 down." },
      { goal: "Costs at most $500 a month", pass: true, detail: "It costs $440 a month." },
    ]);
  });
  it("The backlog that never drains: start backlog 80 msg/s (users still 100%, $560); solution worker1 2 × M, $660", async () => {
    const s = await find("backlog");
    const step = s.steps[0]!;
    expect(gradeStep(model(s.start), step).results.map((r) => [r.pass, r.detail])).toEqual([
      [false, "worker1's backlog grows by 80 msg/s."],
      [true, "100% succeed at 9,000 users."],
      [true, "It costs $560 a month."],
    ]);
    expect(gradeStep(model(s.solution), step).results).toEqual([
      { goal: "No queue backlog grows at 9,000 users", pass: true, detail: "Every queue's consumers keep up." },
      { goal: "At least 99% of requests succeed at 9,000 users", pass: true, detail: "100% succeed at 9,000 users." },
      { goal: "Costs at most $700 a month", pass: true, detail: "It costs $660 a month." },
    ]);
  });
});

describe("Flash sale (D40m, hand-calculated)", () => {
  const open = async () => {
    const s = (await import("./index")).SCENARIOS.find((x) => x.id === "flash-sale");
    if (!s) throw new Error("no flash-sale scenario");
    const model = (d: unknown) => {
      const parsed = parseDocument(JSON.stringify(d));
      if (!parsed.ok) throw new Error("did not parse");
      return parsed.doc.model;
    };
    return { s, step: s.steps[0]!, start: model(s.start), solution: model(s.solution) };
  };
  const withParams = (m: Model, id: string, params: object): Model => ({ ...m, nodes: m.nodes.map((n) => (n.id === id ? ({ ...n, params: { ...n.params, ...params } } as ModelNode) : n)) });

  it("start: half the sale fails, and one queue gives each service a third of the orders", async () => {
    const { step, start } = await open();
    // api1 2,000 ÷ 1,000 drops half, so only 100 orders a second reach pay1: exactly its limit.
    expect(gradeStep(start, step).results).toEqual([
      { goal: "At least 99% of requests succeed at 20,000 users", pass: false, detail: "50% succeed at 20,000 users." },
      { goal: "No outside service refuses calls at 20,000 users", pass: true, detail: "Every call is within its limit." },
      { goal: "Every order reaches pay1, email1, stock1 and analytics1 at 4,000 users", pass: false, detail: "email1 gets 33% of the orders. stock1 gets 33% of the orders. analytics1 gets 33% of the orders." },
      { goal: "No queue backlog grows at 4,000 users", pass: true, detail: "Every queue's consumers keep up." },
      { goal: "Costs at most $1,100 a month", pass: true, detail: "It costs $610 a month." },
    ]);
  });
  it("solution: passes every goal for $1,090, with the loads worked out in D40m", async () => {
    const { step, solution } = await open();
    expect(gradeStep(solution, step).results.map((r) => [r.pass, r.detail])).toEqual([
      [true, "100% succeed at 20,000 users."],
      [true, "Every call is within its limit."],
      [true, "Every order reaches them."],
      [true, "Every queue's consumers keep up."],
      [true, "It costs $1,090 a month."],
    ]);
    const loads = (users: number) => {
      const r = analyseAt(solution, users);
      if ("pass" in r) throw new Error(r.detail);
      return Object.fromEntries(["api1", "db1", "worker1", "pay1", "email1"].map((id) => [id, r.nodes[id]!.offeredLoad]));
    };
    const close = (got: Record<string, number | null>, want: Record<string, number>) => {
      for (const [id, x] of Object.entries(want)) expect(got[id], id).toBeCloseTo(x, 9);
    };
    close(loads(20000), { api1: 0.8, db1: 0.56, worker1: 2, pay1: 1, email1: 4 });
    close(loads(4000), { api1: 0.16, db1: 0.112, worker1: 0.4, pay1: 0.4, email1: 0.8 });
  });
  it("bigger servers and database alone: api1 waits for pay1, which refuses 100 a second", async () => {
    const { step, start } = await open();
    const bigger = withParams(withParams(start, "api1", { instances: 5 }), "db1", { size: "L" });
    expect(gradeStep(bigger, step).results.slice(0, 2).map((r) => [r.pass, r.detail])).toEqual([
      [false, "95% succeed at 20,000 users."],
      [false, "pay1 refuses 100 calls a second."],
    ]);
  });
  it("a payment worker that is too fast is caught, although every customer is happy", async () => {
    const { step, solution } = await open();
    const r = gradeStep(withParams(solution, "worker1", { instances: 2 }), step).results;
    expect(r[0]!.pass).toBe(true);
    expect([r[1]!.pass, r[1]!.detail]).toEqual([false, "pay1 refuses 100 calls a second."]);
  });
  it("leaving out a service fails", async () => {
    const { step, solution } = await open();
    const without: Model = { ...solution, nodes: solution.nodes.filter((n) => n.id !== "stock1"), edges: solution.edges.filter((e) => e.target !== "stock1") };
    expect(gradeStep(without, step).results[2]).toMatchObject({ pass: false, detail: "stock1 isn't in the design." });
  });
  it("a topic subscription that wants only half the orders fails", async () => {
    const { step, solution } = await open();
    const half: Model = { ...solution, edges: solution.edges.map((e) => (e.target === "email1" ? { ...e, ratio: 0.5 } : e)) };
    expect(gradeStep(half, step).results[2]).toMatchObject({ pass: false, detail: "email1 gets 50% of the orders." });
  });
  it("three copies of each order into a shared queue fail: each service gets enough orders, but not every one", async () => {
    const { step, start } = await open();
    const copies: Model = { ...start, edges: start.edges.map((e) => (e.target === "queue1" ? { ...e, ratio: 3 } : e)) };
    expect(gradeStep(copies, step).results[2]).toMatchObject({ pass: false, detail: "queue1 gives each order to only one of email1, stock1 and analytics1." });
  });
  it("keeping a queue for payments beside the topic passes too: $1,050", async () => {
    const { step, solution } = await open();
    const S1 = { instances: 1, size: "S" as const };
    const other: Model = {
      ...withParams(withParams(solution, "cache1", { size: "S" }), "topic1", { size: "S" }),
      edges: [
        ...solution.edges.filter((e) => e.target !== "worker1"),
        { id: "api1->queue1", source: "api1", target: "queue1", ratio: 1, carries: "writes" },
        { id: "queue1->worker1", source: "queue1", target: "worker1", ratio: 1, carries: "both" },
      ],
    };
    const model: Model = { ...other, nodes: [...other.nodes, { id: "queue1", type: "queue", params: S1 }] };
    const g = gradeStep(model, step);
    expect(g.results.map((r) => r.detail)).toContain("It costs $1,050 a month.");
    expect(g.done).toBe(true);
  });
  it("a goal naming no service is invalid content", async () => {
    const { s, step } = await open();
    expect(validateScenario({ ...s, steps: [{ ...step, goals: [{ kind: "delivered", users: 4000, to: [] }] }] })).toEqual([`Step 1 (${step.title}): delivered must name at least one component.`]);
  });
});

describe("D28b unfinished designs (found in the M21 browser check)", () => {
  it("an API server that client1 isn't connected to doesn't count: the result is incomplete", () => {
    const m: Model = {
      settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
        { id: "api1", type: "api", params: { instances: 1, size: "M" } },
      ],
      edges: [],
    };
    const g = checkGoal(m, { kind: "success", users: 1000, atLeast: 99 });
    expect(g.pass).toBe(false);
    expect(g.detail).toMatch(/^The design isn't finished: .*client1/);
  });
});
