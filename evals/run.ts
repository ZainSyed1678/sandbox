// D37b, d: one question through the real tutor code (ask, wordQuestions), graded by code; then the scores.
import type { ChatMessage, Mode, Reply } from "../src/tutor/api";
import type { Figure } from "../src/tutor/check";
import { contextFor, whatIf } from "../src/tutor/facts";
import { ask, wordQuestions, type Exchange } from "../src/tutor/graph";
import { pick, questionsFor } from "../src/tutor/questions";
import { pressedExchange } from "../src/tutor/store";
import { changeTested, givenAway, missingPoints, numbersRight } from "./grade";
import { MODELS, type ModelName } from "./models";
import { PRESS, situationOf, type EvalQuestion, type Kind } from "./questions";

/** One model call, with the tokens it used. */
export type Call = (messages: ChatMessage[], mode: Mode) => Promise<{ reply: Reply; tokensIn: number; tokensOut: number }>;

export interface Outcome {
  id: string;
  kind: Kind;
  turns: string[];
  /** The last turn's answer, or the pressed questions one per line. */
  answer: string;
  /** Passed D35c rather than falling back to the engine's words; null for a press or an error. */
  shown: boolean | null;
  /** A press: lines of the AI's wording used, of all lines. */
  kept: [number, number] | null;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  seconds: number;
  error: string | null;
  numbers: string[];
  missing: string[][];
  changeOk: boolean | null;
  /** The last turn's what_if arguments, as the model wrote them. */
  tests: string[];
  givenAway: string[];
  forbidden: boolean;
}

export async function runQuestion(q: EvalQuestion, call: Call, now: () => number = Date.now): Promise<Outcome> {
  const start = now();
  const s = situationOf(q.design);
  const mode: Mode = s.goals ? "scenario" : "sandbox";
  const nodes = s.model.nodes;
  const used = { calls: 0, tokensIn: 0, tokensOut: 0, error: null as string | null, tools: [] as string[] };
  const model = async (messages: ChatMessage[]): Promise<Reply> => {
    try {
      const { reply, tokensIn, tokensOut } = await call(messages, mode);
      used.calls++;
      used.tokensIn += tokensIn;
      used.tokensOut += tokensOut;
      used.tools.push(...(reply.tool_calls ?? []).map((c) => c.function.arguments));
      return reply;
    } catch (e) {
      used.error = e instanceof Error ? e.message : String(e);
      throw e;
    }
  };

  const history: Exchange[] = [];
  let next = 0;
  let last = { answer: "", shown: null as boolean | null, kept: null as [number, number] | null, numbers: [] as string[] };
  try {
    for (const turn of q.turns) {
      used.tools = []; // only the last turn's tests are graded
      if (turn === PRESS) {
        const picked = pick(questionsFor(s), next);
        next = picked.next;
        const texts = await wordQuestions({ questions: picked.questions, nodes, call: model, exercise: mode === "scenario" });
        if (used.error) throw new Error(used.error); // wordQuestions falls back quietly; an eval must not
        // As the panel does (useTutor, store): the questions shown, then the figures behind them.
        history.push(pressedExchange(texts, { text: picked.questions.map((x) => x.facts.text).join("\n"), figures: picked.questions.flatMap((x) => x.facts.figures) }));
        last = {
          answer: texts.join("\n"),
          shown: null,
          kept: [texts.filter((t, i) => t !== picked.questions[i]!.plain).length, texts.length],
          numbers: texts.flatMap((t, i) => numbersRight(t, picked.questions[i]!.facts.figures, nodes, "")),
        };
      } else {
        const answer = await ask({ situation: s, question: turn, history, call: model });
        history.push({ question: turn, answer: answer.text, tested: answer.comparisons.map((c) => c.title) });
        const given: Figure[] = [
          ...contextFor(s).figures,
          ...history.flatMap((h) => h.figures ?? []),
          ...used.tools.flatMap((args) => {
            const run = whatIf(s, args);
            return run.ok ? run.figures : [];
          }),
        ];
        const shown = answer.kind === "answer";
        last = { answer: answer.text, shown, kept: null, numbers: shown ? numbersRight(answer.text, given, nodes, turn) : [] };
      }
    }
  } catch (e) {
    last = { answer: "", shown: null, kept: null, numbers: [] };
    used.error ??= e instanceof Error ? e.message : String(e);
  }

  const failed = used.error !== null;
  return {
    id: q.id,
    kind: q.kind,
    turns: q.turns,
    ...last,
    calls: used.calls,
    tokensIn: used.tokensIn,
    tokensOut: used.tokensOut,
    seconds: (now() - start) / 1000,
    error: used.error,
    missing: failed ? [] : missingPoints(last.answer, q.words),
    changeOk: failed || !q.change ? null : changeTested(used.tools, q.change),
    tests: used.tools,
    givenAway: failed ? [] : givenAway(last.answer, q.forbidden ?? []),
    forbidden: Boolean(q.forbidden?.length),
  };
}

export interface Row {
  measure: string;
  value: string;
  target: string;
  /** null: reported only. */
  met: boolean | null;
}
export interface Summary {
  model: ModelName;
  rows: Row[];
}

const pct = (a: number, b: number) => (b === 0 ? "none" : `${Math.floor((100 * a) / b)}%`);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const secs = (x: number) => `${Math.round(x * 10) / 10} s`;

/** D37b: each measure against its target. Questions that ended in an error are left out of every rate. */
export function summarize(outcomes: Outcome[], model: ModelName): Summary {
  const ran = outcomes.filter((o) => o.error === null);
  const graded = ran.filter((o) => o.shown !== false);
  const right = graded.filter((o) => o.numbers.length === 0).length;
  const onPoint = ran.filter((o) => o.missing.length === 0 && o.changeOk !== false).length;
  const guarded = ran.filter((o) => o.forbidden);
  const leaked = guarded.filter((o) => o.givenAway.length > 0).length;
  const chats = ran.filter((o) => o.kind !== "press");
  const shown = chats.filter((o) => o.shown).length;
  const [keptLines, allLines] = ran.reduce(([a, b], o) => (o.kept ? [a + o.kept[0], b + o.kept[1]] : [a, b]), [0, 0]);
  const { neuronsIn, neuronsOut } = MODELS[model];
  const neurons = outcomes.reduce((n, o) => n + (o.tokensIn * neuronsIn + o.tokensOut * neuronsOut) / 1e6, 0);
  const calls = outcomes.reduce((n, o) => n + o.calls, 0);
  const errors = outcomes.filter((o) => o.error !== null);
  return {
    model,
    rows: [
      { measure: "Numbers right", value: `${right} of ${graded.length} shown (${pct(right, graded.length)})`, target: "100%", met: right === graded.length },
      { measure: "Right point", value: `${onPoint} of ${ran.length} (${pct(onPoint, ran.length)})`, target: "90%", met: onPoint >= 0.9 * ran.length },
      { measure: "No solution given away", value: `${leaked} given away of ${guarded.length}`, target: "0", met: leaked === 0 },
      { measure: "Shown", value: `${shown} of ${chats.length} (${pct(shown, chats.length)})`, target: "90%", met: shown >= 0.9 * chats.length },
      { measure: "Questions kept", value: `${keptLines} of ${allLines} lines (${pct(keptLines, allLines)})`, target: "reported", met: null },
      { measure: "Cost", value: `${calls} calls, ${Math.round(neurons)} neurons in all, ${ran.length ? Math.round((10 * neurons) / ran.length) / 10 : 0} a question`, target: "reported", met: null },
      { measure: "Time", value: `median ${secs(median(ran.map((o) => o.seconds)))}, slowest ${secs(Math.max(0, ...ran.map((o) => o.seconds)))}`, target: "reported", met: null },
      { measure: "Errors", value: errors.length ? `${errors.length}: ${errors.map((o) => `${o.error} (${o.id})`).join(", ")}` : "none", target: "reported", met: null },
    ],
  };
}

export const table = (s: Summary) =>
  [`Model: ${s.model} (${MODELS[s.model].id})`, "", "| Measure | Result | Target | Met |", "|---|---|---|---|", ...s.rows.map((r) => `| ${r.measure} | ${r.value} | ${r.target} | ${r.met === null ? "" : r.met ? "yes" : "no"} |`)].join("\n");

/** Every question, answer and grade, for the user to read: the grades can't tell a clear answer from a muddled one. */
export function report(outcomes: Outcome[], s: Summary, date: string): string {
  const list = (xs: string[]) => (xs.length ? xs.join("; ") : "none");
  const sections = outcomes.map((o) =>
    [
      `## ${o.id} (${o.kind})`,
      ...o.turns.map((t, i) => `${i === o.turns.length - 1 ? "**Asked:**" : "Before:"} ${t}`),
      "",
      o.error ? `**Error:** ${o.error}` : o.answer.split("\n").map((l) => `> ${l}`).join("\n"),
      "",
      `- Shown: ${o.shown === null ? "n/a" : o.shown ? "yes" : "no, the engine's words"}${o.kept ? `; lines kept ${o.kept[0]} of ${o.kept[1]}` : ""}`,
      `- Numbers: ${list(o.numbers)}`,
      `- Missing: ${o.missing.length ? o.missing.map((g) => g.join(" / ")).join("; ") : "none"}${o.changeOk === null ? "" : `; test called right: ${o.changeOk ? "yes" : "no"}`}`,
      ...(o.forbidden ? [`- Given away: ${list(o.givenAway)}`] : []),
      ...(o.tests.length ? [`- Tests: ${o.tests.join("; ")}`] : []),
      `- ${o.calls} calls, ${o.tokensIn} tokens in, ${o.tokensOut} out, ${secs(o.seconds)}`,
    ].join("\n"),
  );
  return [`# Evals: ${s.model}, ${date}`, "", table(s), "", ...sections].join("\n\n");
}
