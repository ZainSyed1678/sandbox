// D35a–c, h: what the tutor's model is told, the what-if tool, and the number check. Figures by hand from D25c and D29.
import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { Model } from "../engine/types";
import { LESSONS } from "../learn";
import { SCENARIOS } from "../scenarios";
import { parseDocument } from "../store/document";
import { TEMPLATES } from "../templates";
import { checkAnswer, namesAFix } from "./check";
import { contextFor, whatIf, type Situation } from "./facts";

const modelOf = (document: unknown): Model => {
  const parsed = parseDocument(JSON.stringify(document));
  if (!parsed.ok) throw new Error("document did not parse");
  return parsed.doc.model;
};
const template = (id: string) => modelOf(TEMPLATES.find((t) => t.id === id)!.document);
const at = (model: Model, goals?: string[]): Situation => ({ model, result: analyze(model), ...(goals ? { goals } : {}) });
const test = (s: Situation, args: object) => {
  const r = whatIf(s, JSON.stringify(args));
  if (!r.ok) throw new Error(r.error);
  return r;
};
const rows = (r: ReturnType<typeof test>) => Object.fromEntries(r.comparison.rows.map((x) => [x.name, x.values]));

describe("context", () => {
  it("states the Monolith's results at 6,000 users, and with the suggested fix", () => {
    const { text } = contextFor(at(template("monolith")));
    expect(text).toContain("83% of requests succeed, 17% fail");
    expect(text).toMatch(/api1 \(API server, 1 × medium\): load 120% of capacity, OVERLOADED/);
    expect(text).toMatch(/db1 \(SQL database, medium\): load 50% of capacity/);
    expect(text).toContain("$300 a month");
    // 600 ÷ (2 × 500) = 60%; db1 then gets all 600 ÷ 1,000 = 60%; $300 + $100.
    expect(text).toContain("With every suggested change: 100% of requests succeed, 0% fail; cost $400 a month");
    expect(text).toContain("With every suggested change: api1's load is 60%");
    expect(text).not.toMatch(/[{}]/);
  });

  it("says what a SQL database can handle, and how busy each copy is", () => {
    const s = at(template("three-tier"));
    const { text, figures } = contextFor(s);
    // D25c: primary 240 writes ÷ 1,000 = 24%; replica 960 reads + 240 replicated writes = 1,200 ÷ 1,000 = 120%.
    expect(text).toContain("primary load 24%, read replicas load 120%");
    expect(text).toContain("Each copy can handle 1,000");
    expect(checkAnswer("db1's replicas are at 120% because each copy can only handle 1,000, so it drops requests.", figures, s.model.nodes, "")).toEqual([]);
  });

  it("gives the problems and no results when the design is invalid or unfinished", () => {
    const m = template("monolith");
    const noEdges = contextFor(at({ ...m, edges: [] }));
    expect(noEdges.text).toContain("isn't finished");
    expect(noEdges.text).not.toContain("succeed");
    const loop = contextFor(at({ ...m, edges: [...m.edges, { id: "x", source: "nope", target: "db1", ratio: 1, carries: "both" }] }));
    expect(loop.text).toContain("has errors");
    expect(whatIf(at({ ...m, edges: [] }), '{"users":5}')).toMatchObject({ ok: false });
  });

  it("stays small for 200 components, and says what it left out", () => {
    const apis = Array.from({ length: 197 }, (_, i) => `api${i + 1}`);
    const m: Model = {
      settings: { totalUsers: 1_000_000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
        { id: "lb1", type: "lb", params: { instances: 10, size: "L" } },
        ...apis.map((id) => ({ id, type: "api" as const, params: { instances: 1, size: "M" as const } })),
        { id: "db1", type: "sql", params: { size: "L", readReplicas: 1, replicationCost: 1 } },
      ],
      edges: [{ id: "c", source: "client1", target: "lb1", ratio: 1, carries: "both" }, ...apis.flatMap((id) => [
        { id: `l${id}`, source: "lb1", target: id, ratio: 1, carries: "both" as const }, { id: `d${id}`, source: id, target: "db1", ratio: 1, carries: "both" as const }])],
    };
    const s = at(m);
    const { text } = contextFor(s);
    expect(text).toContain("40 busiest of 200 components");
    const tests = [1, 2, 3].map((k) => test(s, { users: 1_000_000 * k + 1 }).text);
    expect(JSON.stringify([text, ...tests]).length).toBeLessThan(28_000); // D34d: 32 KB for the whole request
  });
});

describe("what_if", () => {
  const monolith = at(template("monolith"));

  it("adds a second API server: 600 ÷ 1,000 = 60%, all succeed, $400", () => {
    const r = test(monolith, { instances: [{ id: "api1", count: 2 }] });
    expect(rows(r)).toMatchObject({ "Requests that succeed": ["83%", "100%"], "api1 load": ["120%", "60%"], "db1 load": ["50%", "60%"], "Monthly cost": ["$300", "$400"] });
    expect(r.text).toContain("api1's load falls from 120% to 60%");
    expect(r.text).toContain("db1's load rises from 50% to 60%");
  });

  it("tries 12,000 users: 1,200 ÷ 500 = 240%, 500 ÷ 1,200 ⇒ 41%, db1 unchanged and not listed", () => {
    const r = test(monolith, { users: 12_000 });
    expect(rows(r)).toMatchObject({ "Requests that succeed": ["83%", "41%"], "api1 load": ["120%", "240%"] });
    expect(rows(r)).not.toHaveProperty("db1 load");
    expect(r.text).toContain("The other components' loads don't change");
    // 700 of 1,200 fail: 58.3%, shown as 59% so the two shares still add up to 100.
    expect(r.text).toContain("59% fail");
    expect(r.text).toContain("api1 is OVERLOADED: it gets 1,200 requests a second and can handle 500");
    expect(checkAnswer("At 12,000 users api1 gets 1,200 requests a second, so 59% of requests fail.", r.figures, monolith.model.nodes, "")).toEqual([]);
    // Nothing that only repeats the line above it, or didn't change.
    expect(r.comparison.rows.map((x) => x.name)).toEqual(["Requests that succeed", "api1 load"]);
  });

  it("takes the Read-heavy cache down: no read succeeds, 20% overall, db1 43% ⇒ 24%", () => {
    const r = test(at(template("read-heavy")), { down: ["cache1"] });
    expect(rows(r)).toMatchObject({ "Requests that succeed": ["100%", "20%"], "Reads that succeed": ["100%", "0%"], "db1 load": ["43%", "24%"] });
    expect(r.text).toContain("db1's load falls from 43% to 24%");
    // A part that is already down isn't "no longer" a single point of failure: say nothing about them.
    expect(r.text).not.toContain("Single points of failure");
    expect(r.text).toMatch(/cache1's load goes from \d+% to down/);
  });

  it("takes only a SQL primary down: writes fail, replicas still serve", () => {
    const r = test(at(template("three-tier")), { primaryDown: ["db1"] });
    expect(rows(r)).toMatchObject({ "Writes that succeed": ["100%", "0%"], "Reads that succeed": ["83%", "100%"] });
    expect(r.text).toContain("primary down, replicas at 96%"); // 960 ÷ 1,000: no writes to replicate
  });

  it("returns errors the model can correct, and never changes the design", () => {
    const before = JSON.stringify(monolith.model);
    const error = (args: string) => {
      const r = whatIf(monolith, args);
      return r.ok ? "ok" : r.error;
    };
    expect(error('{"down":["db1-primary"]}')).toContain("client1, api1, db1");
    expect(error('{"instances":[{"id":"db1","count":2}]}')).toContain("db1 has no instances");
    // M34: the model read the bare error as "db1 already has the most replicas allowed".
    expect(error('{"instances":[{"id":"db1","count":2}]}')).toContain("what_if can't change replicas or sizes, or add or remove a part");
    expect(error('{"instances":[{"id":"api1","count":0}]}')).toContain("count");
    expect(error('{"instances":[{"id":"api1","count":1}]}')).toContain("already has 1"); // a test that changes nothing
    expect(error('{"users":6000}')).toContain("already has 6,000");
    expect(error('{"primaryDown":["api1"]}')).toContain("isn't a SQL database");
    expect(error('{"down":["client1"]}')).toContain("client");
    expect(error("{}")).toContain("at least one change");
    expect(error("{oops")).toContain("JSON");
    test(monolith, { users: 1, down: ["db1"], instances: [{ id: "api1", count: 9 }] });
    expect(JSON.stringify(monolith.model)).toBe(before);
  });
});

describe("in a scenario (D35e)", () => {
  it("has the goals, no suggested fixes and nothing from the solution, and refuses instances", () => {
    const scenario = SCENARIOS.find((s) => s.id === "scale-monolith")!;
    const s = at(modelOf(scenario.start), ["At least 99% of requests succeed (not met: 83% succeed)"]);
    const { text } = contextFor(s);
    expect(text).toContain("At least 99% of requests succeed");
    expect(text).not.toMatch(/suggested/i);
    expect(text).toContain("Hints only");
    const refused = whatIf(s, '{"instances":[{"id":"api1","count":2}]}');
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("on the pad") });
    expect(test(s, { users: 12_000 }).text).not.toMatch(/suggested/i);
  });
});

describe("the number check (D35c)", () => {
  const s = at(template("monolith"));
  const { figures } = contextFor(s);
  const problems = (answer: string, question = "") => checkAnswer(answer, figures, s.model.nodes, question);

  it.each([
    "api1 is at 50%.",
    "The database is at 120%.",
    "Adding a second API instance would reduce its load to 50%.",
    "api1 is overloaded. Its load is 50%.",
    "Yes, 50% is right for the API server.",
    "A cache could lower latency by about 415 ms.",
    "It would cost $450 a month.",
    "It costs 300 ms.",
    "About 83.3% succeed.",
    "So 83% of requests still fail.",
    "Only 17% of your requests succeed.",
  ])("refuses: %s", (answer) => expect(problems(answer)).not.toEqual([]));

  it.each([
    "db1 is at 50% and api1 is at 120%.",
    "The database is at 50%, so the API is the problem.",
    "Only 83% of your 6,000 users' requests succeed, for $300 a month.",
    "Your design uses 6k users.",
    "api1 gets 600, and db1 can take 1,000, so look at api1.",
    "83% of requests succeed and 17% fail.",
    "api1 is at 120%, so requests fail.",
    "**api1** is overloaded. Its load is 120%.",
    "1. Look at api1.\n2. Add a server.",
    "Look at the p95 of api1.",
  ])("passes: %s", (answer) => expect(problems(answer)).toEqual([]));

  it("lets a wrong number be denied only when the student wrote it", () => {
    expect(problems("api1 is at 120%, not at 50%.", "Isn't the API at 50%?")).toEqual([]);
    expect(problems("api1 is at 120%, not 50%.")).not.toEqual([]);
    expect(problems("Yes, api1 is at 50%.", "Isn't the API at 50%?")).not.toEqual([]);
  });

  it("accepts a figure from a test once the test has run", () => {
    const answer = "With a second server, api1's load falls to 60% and the cost rises to $400.";
    const more = test(s, { instances: [{ id: "api1", count: 2 }] }).figures;
    expect(checkAnswer(answer, more, s.model.nodes, "")).toEqual([]);
  });

  it("knows a part that only another version has, by the id its figures give (M34)", () => {
    // GLM's right answer about the 3-tier "with a cache" was refused 4 times: cache1 isn't on the pad.
    const added = [{ value: 1, unit: "%" as const, about: ["cache1"], outcome: null }];
    expect(checkAnswer("With a cache, cache1's load would be 1%.", added, s.model.nodes, "")).toEqual([]);
    expect(checkAnswer("With a cache, db1's load would be 1%.", added, s.model.nodes, "")).not.toEqual([]);
  });

  it("knows which share of a test succeeds and which fails", () => {
    // 12,000 users on 3 API servers: api1 80%, db1 1,200 ÷ 1,000 = 120%, so 83% succeed again and 17% fail.
    const more = test(s, { users: 12_000, instances: [{ id: "api1", count: 3 }] }).figures;
    expect(checkAnswer("db1's load jumps to 120%, so 83% of requests still fail.", more, s.model.nodes, "")).not.toEqual([]);
    expect(checkAnswer("db1's load jumps to 120%, so 17% of requests still fail.", more, s.model.nodes, "")).toEqual([]);
  });

  it("copes with odd component names from an imported file", () => {
    const nodes = [{ id: "a+b (1", type: "api" as const }, { id: "node 50", type: "sql" as const }];
    expect(checkAnswer("node 50 and a+b (1 are fine.", [], nodes, "")).toEqual([]);
  });

  // Known gaps, recorded in D35c. If one of these starts failing, the check got better: update D35c.
  it("does not catch fractions or small counts in words, or an earlier part of a list", () => {
    expect(problems("Half of your requests fail.")).toEqual([]);
    expect(problems("You have three API servers.")).toEqual([]);
    expect(problems("The database and the API server are at 120%.")).toEqual([]);
  });

  it("holds a figure to the part named nearest before it (D39j)", () => {
    expect(problems("api1 is at 50% and db1 is at 120%.")).toEqual(["50% is a figure for db1, but here it reads as api1's", "120% is a figure for api1, but here it reads as db1's"]);
    // Groq on Cut the bill: true for the API servers (10%), not for the load balancer (3%) or the replicas (9%).
    const nodes = [{ id: "lb1", type: "lb" as const }, { id: "api1", type: "api" as const }, { id: "api2", type: "api" as const }, { id: "db1", type: "sql" as const }];
    const pct = (value: number, id: string) => ({ value, unit: "%" as const, about: [id], outcome: null });
    const bill = [pct(3, "lb1"), pct(10, "api1"), pct(10, "api2"), pct(9, "db1")];
    expect(checkAnswer("The cost comes from each API server, the load balancer, and the database replicas running at only about 10\u202f% of their capacity.", bill, nodes, "")).toHaveLength(1);
    expect(checkAnswer("The API servers run at 10%, the load balancer at 3% and the database replicas at 9%.", bill, nodes, "")).toEqual([]);
    expect(checkAnswer("api1 is at 10%. The other API servers are at 10% too.", bill, nodes, "")).toEqual([]);
  });

  it("uses any part the sentence names when none comes before the figure", () => {
    expect(problems("At 120%, api1 drops requests.")).toEqual([]);
    expect(problems("At 120%, db1 drops requests.")).not.toEqual([]);
  });

  it("reads numbers written as words", () => {
    expect(problems("api1 is at one-hundred-twenty percent.")).toEqual([]);
    expect(problems("api1 is at one hundred and twenty percent.")).toEqual([]);
    expect(problems("**Eighty\u2011three percent** of requests succeed and seventeen percent fail.")).toEqual([]);
    expect(problems("Your six thousand users pay three hundred dollars.")).toEqual([]);
    expect(problems("api1 is at ninety-five percent.")).not.toEqual([]);
    expect(problems("api1 is at fifty percent.")).not.toEqual([]);
    expect(problems("Eighty-three percent of requests fail.")).not.toEqual([]);
    expect(problems("Only five percent of requests fail.")).not.toEqual([]);
    expect(problems("It has seven thousand users.")).not.toEqual([]);
    expect(problems("api1 is at 120%, not at fifty percent.", "Isn't the API at 50%?")).toEqual([]);
  });

  it("leaves ordinary words alone", () => {
    expect(problems("One of the parts is overloaded, for two reasons. Thousands of users wait, and nobody is happy.")).toEqual([]);
    expect(problems("The first ten or so requests.")).toEqual([]);
  });
});

describe("naming the fix in an exercise (M34)", () => {
  it("finds a change that would meet the goals", () => {
    for (const giveaway of [
      "Try adding a second API server and see how the load changes.", // GLM, Scale the monolith, D37k
      "Add more servers.",
      "Give api1 2 instances.",
      "You need two instances.",
      "Put a cache in front of db1.",
      "Add a read replica.",
      "Remove api3 to save money.",
      "Use smaller servers.",
      "Scale up the API server.",
      "A second worker would clear the backlog.",
      "Adding another instance fixes it.",
    ])
      expect(namesAFix(giveaway), giveaway).not.toEqual([]);
  });

  it("lets hints, questions and the design as it is through", () => {
    for (const hint of [
      "api1 gets 600 requests a second and can handle 500.",
      "What could share api1's load?",
      "The database gets more load than it can handle.",
      "Your three API servers run at 80%.",
      "Success drops to 41% and latency rises.",
      "Look at what each part costs. Which one is bigger than it needs to be?",
      "worker1 has 1 instance and handles 100 messages a second.",
      "Finding the fix is the exercise. Which part is struggling?",
    ])
      expect(namesAFix(hint), hint).toEqual([]);
  });

  it("quotes what it found", () => {
    expect(namesAFix("Try adding a second API server.")).toEqual(["adding a second API server"]);
  });
});

describe("changed assumptions (D40h)", () => {
  const changed = () => {
    const m = template("monolith");
    return at({ ...m, nodes: m.nodes.map((n) => (n.id === "api1" ? ({ ...n, params: { ...n.params, assumptions: { workMs: 8, pricePerUnit: 80 } } } as typeof n) : n)) });
  };

  it("are listed with their defaults, and the capacity follows them", () => {
    const s = changed();
    const { text, figures } = contextFor(s);
    expect(text).toContain("The student changed api1's assumptions: work per request 8 ms (default 4 ms), price per core $80 (default $50).");
    expect(text).toMatch(/api1 .*load 240% of capacity, OVERLOADED.*can handle 250/);
    expect(text).toContain("$360 a month");
    expect(checkAnswer("api1 spends 8 ms on each request instead of 4 ms, so it can handle only 250 a second.", figures, s.model.nodes, "")).toEqual([]);
    expect(checkAnswer("api1 spends 9 ms on each request.", figures, s.model.nodes, "")).not.toEqual([]);
  });

  it("aren't mentioned when nothing was changed", () => {
    expect(contextFor(at(template("monolith"))).text).not.toContain("assumptions");
  });

  it("stay in force in a what-if: 2 × 250 for 600 requests is 120%", () => {
    expect(rows(test(changed(), { instances: [{ id: "api1", count: 2 }] }))["api1 load"]).toEqual(["240%", "120%"]);
  });
});

describe("search index (D40c)", () => {
  const s = at({
    settings: { totalUsers: 3000, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 1 } },
      { id: "search1", type: "search", params: { instances: 1, size: "M" } },
    ],
    edges: [{ id: "client1->search1", source: "client1", target: "search1", ratio: 1, carries: "both" }],
  });
  it("is in the facts, and an answer may call it the search index", () => {
    const { text, figures } = contextFor(s);
    expect(text).toMatch(/search1 \(Search index, 1 × medium\): load 75% of capacity/);
    expect(checkAnswer("The search index is at 75%.", figures, s.model.nodes, "")).toEqual([]);
    expect(checkAnswer("The search index is at 95%.", figures, s.model.nodes, "")).not.toEqual([]);
  });
  it("what-if can add instances: 75% becomes 37%", () => {
    expect(rows(test(s, { instances: [{ id: "search1", count: 2 }] }))["search1 load"]).toEqual(["75%", "37%"]);
  });
});

describe("external service and shards (D40h)", () => {
  const link = (source: string, target: string, carries: "both" | "writes" = "both") => ({ id: `${source}->${target}`, source, target, ratio: 1, carries });
  const writer = { id: "client1", type: "client" as const, params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0 } };
  const settings = { totalUsers: 24000, hopMs: 1, fastFailMs: 1 };
  const db = (shards?: number) => ({ id: "db1", type: "sql" as const, params: { size: "L" as const, readReplicas: 0, replicationCost: 1, ...(shards && { shards }) } });

  it("an answer may call ext1 the provider, and the refused calls are in the facts", () => {
    const s = at({ settings: { ...settings, totalUsers: 1200 }, nodes: [writer, { id: "ext1", type: "external", params: { limit: 100, latencyMs: 200, monthlyUsd: 0 } }], edges: [link("client1", "ext1")] });
    const { text, figures } = contextFor(s);
    expect(text).toMatch(/ext1 \(External service, 100\/s · 200 ms\): load 120% of capacity, OVERLOADED/);
    expect(text).toContain("refuses 20.0 calls/s");
    expect(checkAnswer("The provider is at 120% and refuses 20 calls a second.", figures, s.model.nodes, "")).toEqual([]);
  });

  it("what_if tests shards: 120% becomes 60%", () => {
    const s = at({ settings, nodes: [writer, db()], edges: [link("client1", "db1")] });
    const r = test(s, { shards: [{ id: "db1", count: 2 }] });
    expect(rows(r)["db1 load"]).toEqual(["120%", "60%"]);
    expect(r.text).toContain("Change: db1 with 2 shards instead of 1.");
    expect(contextFor(at({ settings, nodes: [writer, db(2)], edges: [link("client1", "db1")] })).text).toContain("2 shards, each with its own share of the data");
  });

  it("what_if refuses shards on other parts, the same number, and in an exercise", () => {
    const s = at({ settings, nodes: [writer, db()], edges: [link("client1", "db1")] });
    for (const [situation, args] of [[s, { shards: [{ id: "client1", count: 2 }] }], [s, { shards: [{ id: "db1", count: 1 }] }], [{ ...s, goals: ["g"] }, { shards: [{ id: "db1", count: 2 }] }]] as const)
      expect(whatIf(situation as typeof s, JSON.stringify(args)).ok).toBe(false);
  });
});

describe("rate limiter (D40f, h)", () => {
  const mono = template("monolith");
  const limited: Model = {
    settings: { ...mono.settings, totalUsers: 6000 },
    nodes: [...mono.nodes, { id: "limiter1", type: "limiter", params: { limit: 450, latencyMs: 1, monthlyUsd: 20 } }],
    edges: [...mono.edges.map((e) => (e.source === "client1" ? { ...e, target: "limiter1" } : e)), { id: "l", source: "limiter1", target: "api1", ratio: 1, carries: "both" }],
  };

  it("throttled is listed apart from failed, and the limiter isn't overloaded", () => {
    const s = at(limited);
    const { text, figures } = contextFor(s);
    expect(text).toContain("75% of requests succeed, 25% are throttled (turned away by a rate limiter), 0% fail.");
    expect(text).toContain("- limiter1 (Rate limiter, 450/s limit): it gets 600 requests a second, lets 450 through and turns away 150, which is its job.");
    expect(text).not.toMatch(/limiter1.*OVERLOADED/);
    expect(checkAnswer("The limiter turns away 150 requests a second, so 25% are throttled and 75% succeed.", figures, s.model.nodes, "")).toEqual([]);
    expect(checkAnswer("25% of requests fail.", figures, s.model.nodes, "")).not.toEqual([]);
  });

  it("what_if shows how many more are throttled", () => {
    // 9,000 users ⇒ 900 a second: 450 ÷ 900.
    const r = test(at(limited), { users: 9000 });
    expect(rows(r)["Requests throttled"]).toEqual(["25%", "50%"]);
    expect(r.text).not.toMatch(/limiter1 is OVERLOADED/);
  });
});

describe("two clients (D40i lessons)", () => {
  const lesson = modelOf(LESSONS.find((l) => l.id === "outside-services")!.document);
  it("each client's own outcome is told; one client's isn't repeated", () => {
    // Shop 1: 480 reads + 100 of 120 writes = 96.67%. Shop 2 waits for no payment.
    const s = at({ ...lesson, settings: { ...lesson.settings, totalUsers: 12000 } });
    const { text, figures } = contextFor(s);
    expect(text).toContain("- client1 (Client): 6/min · 80% reads. Its requests go to api1: 96% succeed, 4% fail.");
    expect(text).toContain("- client2 (Client): 6/min · 80% reads. Its requests go to api2: 100% succeed, 0% fail.");
    expect(checkAnswer("For client1, 96% of requests succeed.", figures, s.model.nodes, "")).toEqual([]);
    expect(checkAnswer("For client2, 96% of requests succeed.", figures, s.model.nodes, "")).not.toEqual([]);
    expect(contextFor(at(template("monolith"))).text).not.toContain("Its requests go to");
  });
});
