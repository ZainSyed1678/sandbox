// D35c, g: the agent. model → what_if → model → … → check → done, or back to the model with the reason.
// At most 4 model calls; after that the student gets the engine's own words instead of the model's.
import { Annotation, END, START, StateGraph } from "@langchain/langgraph/web";
import { headline, verdict } from "../components/describe";
import type { ChatMessage, Reply } from "./api";
import { checkAnswer, figuresIn, namesAFix, type Figure } from "./check";
import type { ModelNode } from "../engine/types";
import { contextFor, whatIf, type Comparison, type Situation } from "./facts";
import type { AskedQuestion } from "./questions";

const MAX_CALLS = 4;
const REMEMBERED = 3;

export interface Answer {
  /** "engine": the model never gave an answer that passed the number check. */
  kind: "answer" | "engine";
  text: string;
  comparisons: Comparison[];
}
export interface Exchange {
  question: string;
  answer: string;
  /** What its tests changed, such as "12,000 users instead of 6,000". */
  tested: string[];
  /** D36e: figures the tutor gave with its own questions, which the next answers may use. */
  figures?: Figure[];
  /** A press of Question my design: the next question is likely the student's answer to it. */
  pressed?: true;
}

export interface Question {
  situation: Situation;
  question: string;
  history: Exchange[];
  call: (messages: ChatMessage[], signal?: AbortSignal) => Promise<Reply>;
  signal?: AbortSignal;
}

const append = <T>() => Annotation<T[]>({ reducer: (a, b) => a.concat(b), default: () => [] });
const State = Annotation.Root({
  messages: append<ChatMessage>(),
  figures: append<Figure>(),
  comparisons: append<Comparison>(),
  calls: Annotation<number>,
  answer: Annotation<Answer | null>,
});

/** The engine's own account, for when the model's can't be trusted. */
function engineWords({ model, result }: Situation, tested: boolean): string {
  if (result.status !== "ok") return (result.status === "invalid" ? result.errors : result.notices).map((p) => p.message).join(" ");
  const now = `${headline(result)}. ${verdict(model, result).sentence}`;
  return tested ? `The engine's test is below. Your design as it is now: ${now}` : now;
}

export async function ask({ situation, question, history, call, signal }: Question): Promise<Answer> {
  const context = contextFor(situation);
  const graph = new StateGraph(State)
    .addNode("model", async (s) => ({ messages: [await call(s.messages, signal)], calls: s.calls + 1 }))
    .addNode("what_if", (s) => {
      const tests = (s.messages.at(-1) as Reply).tool_calls!.map((c) => ({ id: c.id, run: whatIf(situation, c.function.arguments) }));
      return {
        messages: tests.map(({ id, run }): ChatMessage => ({ role: "tool", tool_call_id: id, content: run.ok ? run.text : run.error })),
        figures: tests.flatMap(({ run }) => (run.ok ? run.figures : [])),
        comparisons: tests.flatMap(({ run }) => (run.ok ? [run.comparison] : [])),
      };
    })
    .addNode("check", (s) => {
      const text = s.messages.at(-1)!.content;
      const problems = checkAnswer(text, s.figures, situation.model.nodes, question);
      const fixes = situation.goals ? namesAFix(text) : [];
      if (fixes.length) problems.push(`it names a change that would meet the goals ("${fixes.join('", "')}"). In an exercise, say which part is struggling and ask a question instead`);
      if (problems.length === 0) return { answer: { kind: "answer" as const, text, comparisons: s.comparisons } };
      return { messages: [{ role: "user" as const, content: `That answer was not shown to the student: ${problems.join("; ")}. Answer the student again and correct this.` }] };
    })
    .addNode("give_up", (s) => ({ answer: { kind: "engine" as const, text: engineWords(situation, s.comparisons.length > 0), comparisons: s.comparisons } }))
    .addEdge(START, "model")
    .addConditionalEdges("model", (s) => ((s.messages.at(-1) as Reply).tool_calls?.length ? "what_if" : "check"), ["what_if", "check"])
    .addConditionalEdges("what_if", (s) => (s.calls < MAX_CALLS ? "model" : "give_up"), ["model", "give_up"])
    .addConditionalEdges("check", (s) => (s.answer ? END : s.calls < MAX_CALLS ? "model" : "give_up"), ["model", "give_up", END])
    .addEdge("give_up", END)
    .compile();

  const remembered = history.slice(-REMEMBERED).flatMap((h): ChatMessage[] => [{ role: "user", content: h.question }, { role: "assistant", content: h.answer }]);
  // "And if I also…": the model only remembers the last test when it sits next to the question.
  const tested = history.at(-1)?.tested ?? [];
  const reminder = tested.length ? `\n(The student's last test was: ${tested.join("; ")}. Only if this question adds to that test, call what_if with those changes and the new ones together. Otherwise ignore it.)` : "";
  // D36j: after a press the model took the student's answer as a new request, and called what_if for changes it can't test.
  const answering = history.at(-1)?.pressed
    ? `\n(The student is answering the questions you asked above. Where you gave figures for another version of the design, such as "With a cache", those are the engine's results for that change: answer with them, and don't call what_if for it.)`
    : "";
  const end = await graph.invoke(
    {
      messages: [...remembered, { role: "user", content: `${context.text}\n\nTHE STUDENT ASKS: ${question}${reminder}${answering}` }],
      figures: [...context.figures, ...history.slice(-REMEMBERED).flatMap((h) => h.figures ?? [])],
      calls: 0,
      answer: null,
    },
    signal ? { signal } : {},
  );
  return end.answer!;
}

/**
 * D36e: one model call rewords the questions code chose. Each line must pass the number check against its own
 * question's figures and end with a question mark; anything else, and any failure of the call, uses the code's wording.
 */
export async function wordQuestions({ questions, nodes, call, signal, exercise = false }: {
  questions: AskedQuestion[];
  nodes: Pick<ModelNode, "id" | "type">[];
  /** In a scenario a line that names the fix uses the code's wording (M34). */
  exercise?: boolean;
  call: (messages: ChatMessage[], signal?: AbortSignal) => Promise<Reply>;
  signal?: AbortSignal;
}): Promise<string[]> {
  const plain = questions.map((q) => q.plain);
  const content = [
    'THE STUDENT PRESSED "Question my design". Reword each question below as one short question for the student, in plain words.',
    `Write them one per line, numbered 1 to ${questions.length}, and nothing else. Keep each one's meaning and every number in it, and use no number that isn't in its facts.`,
    ...questions.map((q, i) => `\n${i + 1}. ${q.plain}\nFacts for ${i + 1}:\n${q.facts.text}`),
  ].join("\n");
  let reply: Reply;
  try {
    const cancelled = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("STOPPED")), { once: true }));
    reply = await Promise.race([call([{ role: "user", content }], signal), cancelled]);
  } catch (e) {
    if (signal?.aborted) throw e;
    return plain; // quota, limit, not switched on: the code's wording still works
  }
  if (reply.tool_calls?.length) return plain;
  const lines = new Map<number, string>();
  for (const m of reply.content.matchAll(/^\s*(\d+)[.)]\s*(.+?)\s*$/gm)) lines.set(Number(m[1]), m[2]!.replace(/[*_`]+/g, ""));
  const ids = nodes.map((n) => n.id);
  return questions.map((q, i) => {
    const line = lines.get(i + 1);
    // The code's numbers are what teaches, so the AI's wording must keep every one of them.
    const kept = (text: string) => figuresIn(q.plain, [], ids).every((f) => figuresIn(text, [], ids).some((g) => g.value === f.value && g.unit === f.unit));
    const ok = line !== undefined && line.length <= 300 && line.endsWith("?") && kept(line) && checkAnswer(line, q.facts.figures, nodes, "").length === 0 && !(exercise && namesAFix(line).length);
    return ok ? line : q.plain;
  });
}
