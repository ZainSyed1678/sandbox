// D35c, g: the agent. model → what_if → model → … → check → done, or back to the model with the reason.
// At most 4 model calls; after that the student gets the engine's own words instead of the model's.
import { Annotation, END, START, StateGraph } from "@langchain/langgraph/web";
import { headline, verdict } from "../components/describe";
import type { ChatMessage, Reply } from "./api";
import { checkAnswer, type Figure } from "./check";
import { contextFor, whatIf, type Comparison, type Situation } from "./facts";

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
  const end = await graph.invoke(
    { messages: [...remembered, { role: "user", content: `${context.text}\n\nTHE STUDENT ASKS: ${question}${reminder}` }], figures: context.figures, calls: 0, answer: null },
    signal ? { signal } : {},
  );
  return end.answer!;
}
