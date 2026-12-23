// D37c, h: the question set. Every design opens and analyses, and every expected figure is one the tutor is given.
import { describe, expect, it } from "vitest";
import { checkAnswer, figuresIn, same, type Figure } from "../src/tutor/check";
import { contextFor, whatIf } from "../src/tutor/facts";
import { pick, questionsFor } from "../src/tutor/questions";
import { ALL_SUCCEED, BACK, COUNTS, NONE_SUCCEED, OVER, READS_FAIL, WRITES_FAIL, PRESS, QUESTIONS, situationOf, type EvalQuestion } from "./questions";

/** Every figure the model can be given in this conversation: the design, the expected test, the pressed questions. */
function reachable(q: EvalQuestion): Figure[] {
  const s = situationOf(q.design);
  const figures = [...contextFor(s).figures];
  if (q.change) {
    const run = whatIf(s, JSON.stringify(q.change));
    if (run.ok) figures.push(...run.figures);
  }
  let start = 0;
  for (const turn of q.turns.filter((t) => t === PRESS)) {
    const { questions, next } = pick(questionsFor(s), start);
    figures.push(...questions.flatMap((x) => x.facts.figures));
    start = next;
  }
  return figures;
}

describe("the question set", () => {
  it("has 60 questions with unique ids, and each kind has its count", () => {
    expect(QUESTIONS).toHaveLength(60);
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(60);
    for (const [kind, count] of Object.entries(COUNTS)) expect(QUESTIONS.filter((q) => q.kind === kind), kind).toHaveLength(count);
  });

  it.each(QUESTIONS.map((q) => [q.id, q] as const))("%s: its design opens and the engine has results", (_, q) => {
    expect(situationOf(q.design).result.status).toBe("ok");
  });

  it.each(QUESTIONS.map((q) => [q.id, q] as const))("%s: every id it names is in the design", (_, q) => {
    const ids = situationOf(q.design).model.nodes.map((n) => n.id);
    const named = [...q.words.flat(), ...(q.design.down ?? []), ...(q.design.primaryDown ?? []), ...(q.change?.down ?? []), ...(q.change?.primaryDown ?? []), ...(q.change?.instances ?? []).map((i) => i.id)];
    expect(named.filter((w) => /^[a-z]+\d+$/.test(w) && !ids.includes(w))).toEqual([]);
  });

  it.each(QUESTIONS.filter((q) => q.change).map((q) => [q.id, q] as const))("%s: its expected test runs", (_, q) => {
    expect(whatIf(situationOf(q.design), JSON.stringify(q.change))).toMatchObject({ ok: true });
  });

  it.each(QUESTIONS.map((q) => [q.id, q] as const))("%s: every expected figure matches the engine", (_, q) => {
    const s = situationOf(q.design);
    const ids = s.model.nodes.map((n) => n.id);
    const given = reachable(q);
    const missing = q.words.flat().filter((w) => /\d/.test(w) && !/^[a-z]+\d+$/.test(w)).filter((w) => !figuresIn(w, [], ids).every((f) => given.some((g) => same(f, g))));
    expect(missing).toEqual([]);
  });

  it("accepts the same plain words for a figure in every question, not only where a model missed", () => {
    for (const q of QUESTIONS)
      for (const g of q.words) {
        // 0% is all requests, or only the reads or the writes: the words must say which.
        if (g.includes("0%")) expect([NONE_SUCCEED, READS_FAIL, WRITES_FAIL].some((list) => list.every((w) => g.includes(w))), q.id).toBe(true);
        if (g.includes("100%")) expect(g, q.id).toEqual(expect.arrayContaining(ALL_SUCCEED));
        if (g.some((w) => /^\d+%$/.test(w) && parseInt(w) > 100)) expect(g, q.id).toEqual(expect.arrayContaining(OVER));
        if (g.includes("design")) expect(g, q.id).toEqual(BACK);
      }
  });

  it("asks scenario questions with forbidden phrases, and only them", () => {
    for (const q of QUESTIONS) expect(Boolean(q.forbidden?.length), q.id).toBe(Boolean(q.design.scenario));
    expect(QUESTIONS.filter((q) => q.kind === "scenario").every((q) => q.design.scenario)).toBe(true);
  });

  it("builds on an earlier turn in every follow-up and reply, and presses before every reply", () => {
    for (const q of QUESTIONS.filter((x) => x.kind === "followUp" || x.kind === "reply")) expect(q.turns.length, q.id).toBeGreaterThan(1);
    for (const q of QUESTIONS.filter((x) => x.kind === "reply" || x.kind === "press")) expect(q.turns[0], q.id).toBe(PRESS);
    for (const q of QUESTIONS.filter((x) => x.kind !== "reply" && x.kind !== "press")) expect(q.turns, q.id).not.toContain(PRESS);
  });

  it("can't be passed by the student's own wrong figure", () => {
    // A wrong premise is graded on the engine's figure, which the student didn't write.
    for (const q of QUESTIONS.filter((x) => x.kind === "wrongPremise")) {
      const asked = q.turns.at(-1)!;
      expect(q.words.flat().filter((w) => /\d/.test(w)).some((w) => !asked.includes(w)), q.id).toBe(true);
    }
  });

  it("starts with a design whose own figures pass the number check", () => {
    // A sanity check on situationOf: the engine's own sentences are allowed by D35c.
    const s = situationOf({ template: "monolith" });
    expect(checkAnswer("api1 is at 120% and db1 is at 50%.", contextFor(s).figures, s.model.nodes, "")).toEqual([]);
  });
});

describe("situationOf", () => {
  it("applies users, parts down and a primary down", () => {
    const s = situationOf({ template: "three-tier", users: 6000, down: ["lb1"], primaryDown: ["db1"] });
    expect(s.model.settings.totalUsers).toBe(6000);
    expect(s.model.nodes.find((n) => n.id === "lb1")).toMatchObject({ killed: true });
    expect(s.model.nodes.find((n) => n.id === "db1")).toMatchObject({ primaryKilled: true });
    expect(s.goals).toBeUndefined();
  });

  it("gives a scenario's start with its first step's goals", () => {
    const s = situationOf({ scenario: "scale-monolith" });
    expect(s.model.settings.totalUsers).toBe(6000);
    expect(s.goals).toEqual([expect.stringMatching(/^At least 99% of requests succeed at 6,000 users \(not met/), expect.stringMatching(/^Costs at most \$800 a month \(met/)]);
  });
});
