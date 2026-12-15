// D36: Question my design. Code picks every question and works out every figure; golden figures from D36g.
import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { Model } from "../engine/types";
import { parseDocument } from "../store/document";
import { TEMPLATES } from "../templates";
import type { Situation } from "./facts";
import { pick, questionsFor, type AskedQuestion } from "./questions";

const template = (id: string): Model => {
  const parsed = parseDocument(JSON.stringify(TEMPLATES.find((t) => t.id === id)!.document));
  if (!parsed.ok) throw new Error("template did not parse");
  return parsed.doc.model;
};
const at = (model: Model, goals?: string[]): Situation => ({ model, result: analyze(model), ...(goals ? { goals } : {}) });
const asked = (id: string) => questionsFor(at(template(id)));
const rule = (list: AskedQuestion[], name: string) => list.find((q) => q.rule === name);
const table = (q: AskedQuestion | undefined) => Object.fromEntries(q!.comparison!.rows.map((r) => [r.name, r.values]));

/** Async with worker1 called straight from api1: the queue taken out. */
const asyncDirect = (): Model => {
  const m = template("async");
  return {
    ...m,
    nodes: m.nodes.filter((n) => n.id !== "queue1"),
    edges: [...m.edges.filter((e) => e.source !== "queue1" && e.target !== "queue1"), { id: "api1->worker1", source: "api1", target: "worker1", ratio: 1, carries: "writes" }],
  };
};

describe("weak parts (D36b)", () => {
  it("asks about the Monolith's overloaded server and its single points of failure", () => {
    const list = asked("monolith");
    expect(list[0]).toMatchObject({ rule: "OVERLOADED", ids: ["api1"], plain: "api1 is at 120%, so 17% of requests fail. What is sending it more than it can handle?" });
    expect(rule(list, "SPOF")!.plain).toBe("If api1 fails, 0% of requests succeed instead of 83%. What would keep them working?");
    expect(rule(list, "REVIEW")!.plain).toBe("Reads reach the database with no cache (client1, db1). What could go wrong with that?");
  });

  it("asks when the 3-tier loses db1's primary: 80% instead of 86%", () => {
    const spof = asked("three-tier").filter((q) => q.rule === "SPOF");
    expect(spof.map((q) => q.ids[0])).toEqual(["db1", "dns1", "lb1"]);
    expect(spof[0]!.plain).toBe("If db1's primary fails, 80% of requests succeed instead of 86%. What would keep them working?");
    expect(asked("three-tier")[0]!.plain).toBe("db1 is at 120%, so 14% of requests fail. What is sending it more than it can handle?");
  });

  it("says when the busiest part reaches 100%: 12,000 ÷ 0.8 = 15,000 users", () => {
    const list = asked("read-heavy");
    expect(list[0]).toMatchObject({ rule: "NEAR_CAPACITY", ids: ["api1"], plain: "api1 is at 80%. At 15,000 users it reaches 100%. What would you change before then?" });
    expect(rule(list, "OVERLOADED")).toBeUndefined();
    expect(rule(list, "REVIEW")).toBeUndefined();
  });

  it("asks about a worker's backlog, since a worker behind a queue fails no one: 120 − 100 = 20", () => {
    expect(asked("async")[0]!.plain).toBe("worker1 is at 120%, so its backlog grows by 20 messages a second. What happens to that work?");
  });

  it("asks nothing about capacity below 70%, or failure with no single point of failure", () => {
    const m: Model = {
      settings: { totalUsers: 6_000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
        { id: "api1", type: "api", params: { instances: 2, size: "L" } },
        { id: "store1", type: "nosql", params: { instances: 2, size: "M" } },
      ],
      edges: [{ id: "a", source: "client1", target: "api1", ratio: 1, carries: "both" }, { id: "b", source: "api1", target: "store1", ratio: 1, carries: "both" }],
    };
    const rules = questionsFor(at(m)).map((q) => q.rule);
    expect(rules).not.toContain("NEAR_CAPACITY"); // 600 ÷ 2,000 = 30%
    expect(rules).not.toContain("OVERLOADED");
    expect(rules).not.toContain("SPOF");
    expect(rules).not.toContain("SQL_OR_NOSQL");
  });
});

describe("other styles (D36c)", () => {
  it("compares one more replica with a cache for the 3-tier's busy database", () => {
    const q = rule(asked("three-tier"), "CACHE_OR_REPLICA");
    expect(q!.comparison!.columns).toEqual(["Now", "One more replica", "A cache"]);
    // (960 + 2 × 240) ÷ 2,000 = 72%; (960 × 0.2 + 240) ÷ 1,000 = 43.2%.
    expect(table(q)).toMatchObject({ "Requests that succeed": ["86%", "100%", "100%"], "db1 load": ["120%", "72%", "43%"], "Monthly cost": ["$745", "$945", "$825"] });
    expect(q!.note).toContain("old data");
    expect(rule(asked("monolith"), "CACHE_OR_REPLICA")).toBeUndefined(); // db1 at 50%
    expect(rule(asked("read-heavy"), "CACHE_OR_REPLICA")).toBeUndefined(); // already has a cache
  });

  it("compares SQL with NoSQL: Monolith 50% ⇒ 12%, $260; 3-tier 120% ⇒ 15%, $665", () => {
    expect(table(rule(asked("monolith"), "SQL_OR_NOSQL"))).toMatchObject({ "Requests that succeed": ["83%", "83%"], "db1 load": ["50%", "12%"], "Monthly cost": ["$300", "$260"] });
    const q = rule(asked("three-tier"), "SQL_OR_NOSQL");
    expect(q!.comparison!.columns).toEqual(["Now", "NoSQL instead"]);
    expect(table(q)).toMatchObject({ "Requests that succeed": ["86%", "100%"], "db1 load": ["120%", "15%"], "Monthly cost": ["$745", "$665"] });
    expect(q!.note).toContain("doesn't model");
  });

  it("compares the Async queue with a direct call: 29/30 ⇒ 96%, writes 83%, $500, and back", () => {
    const q = rule(asked("async"), "QUEUE_OR_DIRECT");
    expect(q!.comparison!.columns).toEqual(["Now", "Direct call"]);
    expect(table(q)).toMatchObject({ "Requests that succeed": ["100%", "96%"], "Writes that succeed": ["100%", "83%"], "Monthly cost": ["$560", "$500"] });
    expect(rule(asked("async"), "DIRECT_OR_QUEUE")).toBeUndefined();
    expect(rule(asked("monolith"), "QUEUE_OR_DIRECT")).toBeUndefined();

    const back = rule(questionsFor(at(asyncDirect())), "DIRECT_OR_QUEUE");
    expect(back!.comparison!.columns).toEqual(["Now", "With a queue"]);
    expect(table(back)).toMatchObject({ "Requests that succeed": ["96%", "100%"], "Monthly cost": ["$500", "$560"] });
  });

  it("says which parts a version adds or takes away, and leaves out lines with nothing in them (M34)", () => {
    const cache = rule(asked("three-tier"), "CACHE_OR_REPLICA")!.facts.text;
    expect(cache).not.toContain("—");
    expect(cache).toContain("With a cache, cache1's load would be 1% (cache1 is the part this version adds; it isn't on the pad).");
    const direct = rule(asked("async"), "QUEUE_OR_DIRECT")!.facts.text;
    expect(direct).not.toContain("—");
    expect(direct).toContain("With a direct call there would be no queue1 (queue1's load is 1% now).");
  });

  it("never changes the design on the pad", () => {
    for (const m of [template("three-tier"), template("async"), asyncDirect()]) {
      const before = JSON.stringify(m);
      questionsFor(at(m));
      expect(JSON.stringify(m)).toBe(before);
    }
  });

  it("gives the model each version's figures, and gives none in a scenario", () => {
    const q = rule(asked("three-tier"), "CACHE_OR_REPLICA")!;
    expect(q.facts.text).toContain("With a cache: 100% of requests succeed, 0% fail");
    expect(q.facts.figures).toContainEqual({ value: 945, unit: "$", about: [], outcome: null });
    const rules = questionsFor(at(template("three-tier"), ["At least 99% of requests succeed (not met: 86% succeed)"])).map((x) => x.rule);
    expect(rules).toEqual(["OVERLOADED", "SPOF", "SPOF", "SPOF", "REVIEW"]);
  });
});

describe("choosing 3 (D36d)", () => {
  it("takes a weak part, another style, a weak part; then the next 3; then starts over", () => {
    const list = asked("three-tier");
    expect(list.map((q) => `${q.rule} ${q.ids.join(",")}`)).toEqual([
      "OVERLOADED db1", "CACHE_OR_REPLICA db1", "SPOF db1", "SPOF dns1", "SQL_OR_NOSQL db1", "SPOF lb1", "REVIEW client1,db1",
    ]);
    expect(pick(list, 0)).toEqual({ questions: list.slice(0, 3), next: 3 });
    expect(pick(list, 3)).toEqual({ questions: list.slice(3, 6), next: 6 });
    expect(pick(list, 6)).toEqual({ questions: [list[6], list[0], list[1]], next: 2 });
    expect(asked("monolith").map((q) => q.rule)).toEqual(["OVERLOADED", "SQL_OR_NOSQL", "SPOF", "SPOF", "REVIEW"]);
  });

  it("asks nothing about an unfinished design", () => {
    const m = template("monolith");
    expect(questionsFor(at({ ...m, edges: [] }))).toEqual([]);
    expect(pick([], 4)).toEqual({ questions: [], next: 0 });
  });
});
