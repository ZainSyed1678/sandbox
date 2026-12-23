// D38(g): runs the design generator on the 30 descriptions, grades it by its own checks, and keeps every conversation.
import type { CheckResult } from "../src/agents/checks";
import { draftDesign } from "../src/agents/draft";
import type { ChatMessage } from "../src/tutor/api";
import type { DraftCase } from "./drafts";
import { MODELS, type ModelName } from "./models";
import { table, type Call, type Summary } from "./run";

export interface Turn {
  /** What this call added to the conversation: the request, or the feedback on the last draft. */
  sent: string[];
  reply: string;
}

export interface DraftOutcome {
  id: string;
  passed: boolean;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  seconds: number;
  /** The best draft's checks, or null if none loaded. */
  checks: CheckResult[] | null;
  /** D38(r): the best draft's refused calls, and what code changed. */
  warnings: string[];
  steps: string[];
  problem: string | null;
  /** A Worker refusal (D34e) or any other failure; such drafts are left out of the rates. */
  error: string | null;
  turns: Turn[];
}

const said = (m: ChatMessage) =>
  m.role === "assistant" ? [m.content, ...(m.tool_calls ?? []).map((c) => `${c.function.name}(${c.function.arguments})`)].filter(Boolean).join("\n") : m.content;

export async function runDraft(d: DraftCase, call: Call, now: () => number = Date.now): Promise<DraftOutcome> {
  const start = now();
  const turns: Turn[] = [];
  let [tokensIn, tokensOut, seen] = [0, 0, 0];
  const ask = async (messages: ChatMessage[]) => {
    const r = await call(messages, "draft");
    turns.push({ sent: messages.slice(seen).map(said), reply: said(r.reply) });
    seen = messages.length + 1; // the reply is pushed next
    tokensIn += r.tokensIn;
    tokensOut += r.tokensOut;
    return r.reply;
  };
  const base = { id: d.id, turns, warnings: [] as string[], steps: [] as string[] };
  try {
    const r = await draftDesign(ask, d.description, d.wanted);
    const time = { tokensIn, tokensOut, seconds: (now() - start) / 1000 };
    return { ...base, ...time, passed: r.passed, calls: r.calls, checks: r.best?.checks ?? null, warnings: r.best?.warnings ?? [], steps: r.best?.steps ?? [], problem: r.problem, error: r.stopped };
  } catch (e) {
    const time = { tokensIn, tokensOut, seconds: (now() - start) / 1000 };
    return { ...base, ...time, passed: false, calls: turns.length, checks: null, problem: null, error: e instanceof Error ? e.message : String(e) };
  }
}

const pct = (a: number, b: number) => (b === 0 ? "none" : `${Math.floor((100 * a) / b)}%`);

/** D38(g): passing on the first draft (70%) and after repairs (90%), cost and time. */
export function summarizeDrafts(outcomes: DraftOutcome[], model: ModelName): Summary {
  const ran = outcomes.filter((o) => o.error === null);
  const first = ran.filter((o) => o.passed && o.calls === 1).length;
  const passed = ran.filter((o) => o.passed).length;
  const { neuronsIn, neuronsOut } = MODELS[model];
  const neurons = outcomes.reduce((n, o) => n + (o.tokensIn * neuronsIn + o.tokensOut * neuronsOut) / 1e6, 0);
  const calls = outcomes.reduce((n, o) => n + o.calls, 0);
  const errors = outcomes.filter((o) => o.error !== null);
  const failedChecks = new Map<string, number>();
  for (const o of ran.filter((x) => !x.passed)) {
    const names = o.checks ? o.checks.filter((c) => c.state === "fail").map((c) => c.name) : ["never loaded"];
    for (const n of names) failedChecks.set(n, (failedChecks.get(n) ?? 0) + 1);
  }
  return {
    model,
    rows: [
      { measure: "Passes on the first draft", value: `${first} of ${ran.length} (${pct(first, ran.length)})`, target: "70%", met: first >= 0.7 * ran.length },
      { measure: "Passes after repairs", value: `${passed} of ${ran.length} (${pct(passed, ran.length)})`, target: "90%", met: passed >= 0.9 * ran.length },
      { measure: "Passes with a provider refusing calls", value: ran.filter((o) => o.passed && o.warnings.length).map((o) => o.id).join(", ") || "none", target: "reported", met: null },
      { measure: "Failing, by check", value: [...failedChecks].map(([n, k]) => `${n} ${k}`).join(", ") || "none", target: "reported", met: null },
      { measure: "Cost", value: `${calls} calls, ${Math.round(neurons)} neurons in all, ${ran.length ? Math.round((10 * neurons) / ran.length) / 10 : 0} a draft`, target: "reported", met: null },
      { measure: "Errors", value: errors.length ? `${errors.length}: ${errors.map((o) => `${o.error} (${o.id})`).join(", ")}` : "none", target: "reported", met: null },
    ],
  };
}

/** Every conversation, for reading: why a repair didn't fix a draft is only visible here. */
export function draftReport(cases: DraftCase[], outcomes: DraftOutcome[], s: Summary, date: string): string {
  const sections = outcomes.map((o) => {
    const d = cases.find((c) => c.id === o.id)!;
    return [
      `## ${o.id}: ${o.passed ? "passed" : "failed"} after ${o.calls} call${o.calls === 1 ? "" : "s"}`,
      `${d.description} (${JSON.stringify(d.wanted)})`,
      ...o.turns.flatMap((t, i) => [`**Call ${i + 1}, sent:**`, ...t.sent.map((x) => "```\n" + x + "\n```"), `**Reply:**`, "```\n" + t.reply + "\n```"]),
      o.checks ? ["**Best draft's checks:**", ...o.checks.map((c) => `- ${c.name}: ${c.state}: ${c.detail}`)].join("\n") : `**No draft loaded.** ${o.problem ?? ""}`,
      ...(o.steps.length ? [`**Sized by code:** ${o.steps.join(", ")}`] : []),
      ...(o.warnings.length ? [`**Warning:** ${o.warnings.join(" ")}`] : []),
      ...(o.error ? [`**Error:** ${o.error}`] : []),
      `- ${o.tokensIn} tokens in, ${o.tokensOut} out, ${Math.round(o.seconds * 10) / 10} s`,
    ].join("\n\n");
  });
  return [`# Draft evals: ${s.model}, ${date}`, "", table(s), "", ...sections].join("\n\n");
}
