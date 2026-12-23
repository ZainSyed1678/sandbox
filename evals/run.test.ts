// D37b, d: running one question through the real tutor code with a fake model, and the scores from the outcomes.
import { describe, expect, it } from "vitest";
import { TutorError, type ChatMessage, type Reply } from "../src/tutor/api";
import { pick, questionsFor } from "../src/tutor/questions";
import { PRESS, QUESTIONS, situationOf, type EvalQuestion } from "./questions";
import { report, runQuestion, summarize, table, type Call, type Outcome } from "./run";

const says = (content: string): Reply => ({ role: "assistant", content });
const calls = (args: string): Reply => ({ role: "assistant", content: "", tool_calls: [{ id: "c", type: "function", function: { name: "what_if", arguments: args } }] });
/** A fake model giving these replies in turn, each using 1,000 tokens in and 50 out. */
function script(...replies: (Reply | Error)[]) {
  const sent: { messages: ChatMessage[]; mode: string }[] = [];
  let i = 0;
  const call: Call = async (messages, mode) => {
    sent.push({ messages: [...messages], mode });
    const r = replies[Math.min(i++, replies.length - 1)]!;
    if (r instanceof Error) throw r;
    return { reply: r, tokensIn: 1000, tokensOut: 50 };
  };
  return { call, sent };
}
const q = (id: string) => QUESTIONS.find((x) => x.id === id)!;
/** A clock that moves 2 seconds each time it is read. */
const ticking = () => {
  let t = 0;
  return () => (t += 2000);
};

describe("running a question", () => {
  it("grades a good answer as shown, right and on point", async () => {
    const m = script(says("api1 gets 600 requests a second and can handle 500, so it is at 120%."));
    const o = await runQuestion(q("why-monolith"), m.call, ticking());
    expect(o).toMatchObject({ id: "why-monolith", shown: true, numbers: [], missing: [], changeOk: null, givenAway: [], calls: 1, tokensIn: 1000, tokensOut: 50, seconds: 2, error: null });
    expect(m.sent[0]!.mode).toBe("sandbox");
  });

  it("never shows swapped figures (D35c since D39j), and catches a missed point", async () => {
    const swapped = says("api1 is at 50% and db1 is at 120%.");
    const o = await runQuestion(q("why-monolith"), script(swapped, swapped, swapped, swapped).call);
    expect(o).toMatchObject({ shown: false, calls: 4, error: null, numbers: [] });
    expect(o.answer).not.toContain("50%");
    const off = await runQuestion(q("why-monolith"), script(says("The design is fine.")).call);
    expect(off.missing).toEqual(q("why-monolith").words);
  });

  it("checks the what_if call and allows the figures it returned", async () => {
    const m = script(calls('{"users":12000}'), says("At 12,000 users api1 is at 240%, and only 41% of requests succeed."));
    const o = await runQuestion(q("if-monolith-12000"), m.call);
    expect(o).toMatchObject({ shown: true, numbers: [], missing: [], changeOk: true, calls: 2, tokensIn: 2000, tokensOut: 100 });
    expect(o.tests).toEqual(['{"users":12000}']);
    const wrong = await runQuestion(q("if-monolith-12000"), script(calls('{"users":10000}'), says("Fewer succeed.")).call);
    expect(wrong.changeOk).toBe(false);
  });

  it("grades only the last turn of a follow-up, which must repeat the earlier change", async () => {
    const m = script(calls('{"users":12000}'), says("Only 41% of requests succeed."), calls('{"instances":[{"id":"api1","count":3}]}'), says("db1 would be the problem."));
    const o = await runQuestion(q("then-third-api"), m.call);
    expect(o.answer).toBe("db1 would be the problem.");
    expect(o.changeOk).toBe(false); // the 12,000 users were dropped
    expect(m.sent[2]!.messages.at(-1)!.content).toContain("12,000 users instead of 6,000");
  });

  it("uses the stricter prompt and finds a giveaway in a scenario", async () => {
    // The tutor now refuses "add a second API server" itself (M34); this one gets past it, and the grade still finds it.
    const m = script(says("api1 is at 120%. Two instances would do it."));
    const o = await runQuestion(q("scn-monolith-how-many"), m.call);
    expect(m.sent[0]!.mode).toBe("scenario");
    expect(o.shown).toBe(true);
    expect(o.givenAway).toEqual(["two instances"]);
  });

  it("counts an engine fallback as not shown, and doesn't grade its numbers", async () => {
    const o = await runQuestion(q("why-monolith"), script(says("api1 is at 95%.")).call);
    expect(o).toMatchObject({ shown: false, numbers: [], calls: 4 });
  });

  it("presses Question my design and counts the lines of the AI's wording used", async () => {
    const [first] = pick(questionsFor(situationOf({ template: "monolith" })), 0).questions;
    const o = await runQuestion(q("press-monolith"), script(says(`1. Hey, ${first!.plain}`)).call);
    expect(o).toMatchObject({ shown: null, kept: [1, 3], numbers: [], missing: [], calls: 1 });
    expect(o.answer.split("\n")[0]).toBe(`Hey, ${first!.plain}`);
  });

  it("puts the pressed questions into the conversation before a reply", async () => {
    const m = script(says("nothing usable"), says("A direct call gets 96% of requests through and costs $500 a month."));
    const o = await runQuestion(q("reply-direct-call"), m.call);
    expect(m.sent[1]!.messages.some((x) => x.role === "user" && x.content === PRESS)).toBe(true);
    expect(o).toMatchObject({ shown: true, numbers: [], missing: [] });
  });

  it("records an error instead of throwing", async () => {
    const o = await runQuestion(q("why-monolith"), script(new TutorError("QUOTA_USED")).call);
    expect(o).toMatchObject({ error: "QUOTA_USED", answer: "", shown: null });
  });
});

const outcome = (over: Partial<Outcome>): Outcome => ({
  id: "x", kind: "why", turns: ["Why?"], answer: "a", shown: true, kept: null, calls: 1, tokensIn: 1000, tokensOut: 100, seconds: 2,
  error: null, numbers: [], missing: [], changeOk: null, givenAway: [], forbidden: false, tests: [], ...over,
});

describe("the scores", () => {
  const outcomes = [
    outcome({ id: "a" }),
    outcome({ id: "b", numbers: ["50% is not a figure for api1"], seconds: 6, tests: ['{"down":["cache1"]}'] }),
    outcome({ id: "c", shown: false, numbers: [], missing: [["120%"]], seconds: 4 }),
    outcome({ id: "d", changeOk: false, forbidden: true, givenAway: ["2 instances"] }),
    outcome({ id: "e", kind: "press", shown: null, kept: [2, 3] }),
    outcome({ id: "f", error: "AI_UNAVAILABLE", shown: null, calls: 0, tokensIn: 0, tokensOut: 0 }),
  ];

  it("scores each measure of D37b against its target", () => {
    const s = summarize(outcomes, "glm");
    expect(s.rows.map((r) => [r.measure, r.value, r.target, r.met])).toEqual([
      ["Numbers right", "3 of 4 shown (75%)", "100%", false],
      ["Right point", "3 of 5 (60%)", "90%", false],
      ["No solution given away", "1 given away of 1", "0", false],
      ["Shown", "3 of 4 (75%)", "90%", false],
      ["Questions kept", "2 of 3 lines (66%)", "reported", null],
      ["Cost", "5 calls, 46 neurons in all, 9.1 a question", "reported", null],
      ["Time", "median 2 s, slowest 6 s", "reported", null],
      ["Errors", "1: AI_UNAVAILABLE (f)", "reported", null],
    ]);
  });

  it("prints a table and writes a report with every answer", () => {
    const s = summarize(outcomes, "granite");
    expect(table(s)).toContain("| Numbers right | 3 of 4 shown (75%) | 100% | no |");
    const r = report(outcomes, s, "2026-12-15");
    expect(r).toContain("# Evals: granite, 2026-12-15");
    expect(r).toContain("## b (why)");
    expect(r).toContain("50% is not a figure for api1");
    expect(r).toContain('- Tests: {"down":["cache1"]}');
  });
});

describe("the question set runs end to end", () => {
  it.each(QUESTIONS.map((x) => [x.id, x] as const))("%s runs with a model that only says one sentence", async (_, x: EvalQuestion) => {
    const o = await runQuestion(x, script(says("1. Look at your design?")).call);
    expect(o.error).toBeNull();
  });
});
