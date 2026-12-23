// D29: lessons. Numbers hand-calculated in D29e (Monolith: client1 → api1 (1 × M) → db1 (M, no replicas)).
import { describe, expect, it } from "vitest";
import monolith from "../templates/monolith.json";
import type { Model } from "../engine/types";
import { parseDocument } from "../store/document";
import { modelAt, stopAt, validateLesson, type Lesson, type Stop } from "./lessons";

const model = (d: unknown): Model => {
  const parsed = parseDocument(JSON.stringify(d));
  if (!parsed.ok) throw new Error("did not parse");
  return parsed.doc.model;
};
const mono = model(monolith);
const stop = (s: Partial<Stop>): Stop => ({ title: "A stop", text: "", highlight: [], ...s });
const text = (m: Model, s: Partial<Stop>) => {
  const r = stopAt(m, stop(s));
  if (!r.ok) throw new Error(r.problem);
  return r.text;
};

describe("D29b stopAt fills live values", () => {
  it("4,000 users: api1 80%, db1 40%, 100% succeed, $300", () => {
    expect(text(mono, { users: 4000, text: "{users} users: api1 at {load:api1}, db1 at {load:db1}, {success} succeed, {cost} a month." })).toBe(
      "4,000 users: api1 at 80%, db1 at 40%, 100% succeed, $300 a month.",
    );
  });
  it("no users given: the document's own 6,000; api1 120% accepts 500, db1 gets 500; 83%", () => {
    expect(text(mono, { text: "{offered:api1} req/s reach api1 ({load:api1}); db1 gets {offered:db1} ({load:db1}); {success} succeed at {users}." })).toBe(
      "600 req/s reach api1 (120%); db1 gets 500 (50%); 83% succeed at 6,000.",
    );
  });
  it("api1 killed at 4,000: api1 down with 400 arriving, db1 gets 0, 0% succeed, cost unchanged", () => {
    expect(text(mono, { users: 4000, kill: ["api1"], text: "api1 is {load:api1} with {offered:api1} arriving; db1 gets {offered:db1}; {success} succeed; {cost}." })).toBe(
      "api1 is down with 400 arriving; db1 gets 0; 0% succeed; $300.",
    );
  });
  it("text without placeholders is returned as written", () => {
    expect(text(mono, { text: "One server does everything." })).toBe("One server does everything.");
  });
  it("returns the stop's model and analysis for the pad", () => {
    const r = stopAt(mono, stop({ users: 4000, kill: ["db1"] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.model.settings.totalUsers).toBe(4000);
    expect(r.model.nodes.find((n) => n.id === "db1")).toMatchObject({ killed: true });
    expect(r.result.overall.successCombined).toBe(0);
  });
  it("an invalid design gives the D28b sentence, never a throw", () => {
    const broken: Model = { ...mono, edges: [...mono.edges, { id: "api1->db9", source: "api1", target: "db9", ratio: 1, carries: "both" }] };
    expect(stopAt(broken, stop({ text: "{success}" }))).toEqual({ ok: false, problem: "The design has errors to fix first." });
  });
  it("an unfinished design gives the first notice", () => {
    const lone: Model = { ...mono, nodes: [mono.nodes[0]!], edges: [] };
    const r = stopAt(lone, stop({ text: "{success}" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toMatch(/^The design isn't finished: .*client1/);
  });
});

describe("D40i live values of one client", () => {
  it("served and latency: Monolith at 3,000 users, 100% in 1 + 5 ÷ 0.4 + 1 + 10 ÷ 0.7 = 28.8 ms", () => {
    expect(text(mono, { users: 3000, text: "{served:client1} in {latency:client1}" })).toBe("100% in 29 ms");
    expect(text(mono, { users: 6000, text: "{served:client1} in {latency:client1}" })).toBe("83% in unbounded");
  });
  it("only a client has them", () => {
    const problems = validateLesson({ id: "x", title: "X", summary: "", document: monolith, stops: [stop({ title: "S", text: "{served:api1}" })] });
    expect(problems).toEqual(['Stop 1 ("S"): {served:api1} needs a client, and api1 isn\'t one.']);
  });
});

describe("D29a modelAt (shared with D28b goals)", () => {
  it("clears saved kills, sets users, applies only the given kills, and doesn't change its input", () => {
    const saved: Model = { ...mono, nodes: mono.nodes.map((n) => (n.id === "api1" ? { ...n, killed: true } : n)) };
    const before = JSON.stringify(saved);
    const m = modelAt(saved, 4000, ["db1"]);
    expect(JSON.stringify(saved)).toBe(before);
    expect(m.settings.totalUsers).toBe(4000);
    expect(m.nodes.map((n) => [n.id, "killed" in n && n.killed === true])).toEqual([
      ["client1", false],
      ["api1", false],
      ["db1", true],
    ]);
  });
  it("a document saved with api1 killed shows the clean design's numbers", () => {
    const saved: Model = { ...mono, nodes: mono.nodes.map((n) => (n.id === "api1" ? { ...n, killed: true } : n)) };
    expect(text(saved, { users: 4000, text: "{load:api1} {success}" })).toBe("80% 100%");
  });
});

describe("D29c validateLesson", () => {
  const lesson = (l: Partial<Lesson>): Lesson => ({ id: "mono", title: "Monolith", summary: "One server.", document: monolith, stops: [stop({ text: "{success}" })], ...l });
  it("a good lesson has no problems", () => {
    expect(validateLesson(lesson({ stops: [stop({ users: 4000, highlight: ["api1"], kill: ["db1"], text: "{load:api1} {offered:db1} {users} {cost}" })] }))).toEqual([]);
  });
  it("lists every problem at once", () => {
    expect(
      validateLesson(
        lesson({
          stops: [
            stop({ title: "One", highlight: ["api9"], kill: ["db9"], text: "{speed} {load:cache1} {offered} {success" }),
          ],
        }),
      ),
    ).toEqual([
      'Stop 1 ("One"): highlights api9, which isn\'t in the design.',
      'Stop 1 ("One"): kills db9, which isn\'t in the design.',
      'Stop 1 ("One"): {speed} isn\'t a live value.',
      'Stop 1 ("One"): {load:cache1} names cache1, which isn\'t in the design.',
      'Stop 1 ("One"): {offered} needs a component id.',
    ]);
  });
  it("D31d: primaryDown names a SQL database in the design", () => {
    expect(validateLesson(lesson({ stops: [stop({ primaryDown: ["db1"] })] }))).toEqual([]);
    expect(validateLesson(lesson({ stops: [stop({ title: "P", primaryDown: ["api1", "db9"] })] }))).toEqual([
      "Stop 1 (\"P\"): takes down api1's primary, but api1 isn't a SQL database in the design.",
      "Stop 1 (\"P\"): takes down db9's primary, but db9 isn't a SQL database in the design.",
    ]);
  });
  it("no stops, and a document that doesn't open", () => {
    expect(validateLesson(lesson({ stops: [] }))).toEqual(["The lesson has no stops."]);
    expect(validateLesson(lesson({ document: { version: 1 } }))[0]).toMatch(/^The document doesn't open \(/);
  });
  it("a stop whose design is unfinished can't ship", () => {
    const lone = { ...monolith, model: { ...monolith.model, nodes: [monolith.model.nodes[0]], edges: [] } };
    expect(validateLesson(lesson({ document: lone, stops: [stop({ title: "Alone", text: "" })] }))).toEqual([
      expect.stringMatching(/^Stop 1 \("Alone"\): The design isn't finished: /),
    ]);
  });
});
