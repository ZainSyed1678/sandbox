import { useStore } from "zustand";
import { SCENARIOS } from "../scenarios";
import { gradeStep } from "../scenarios/scenarios";
import { analysisOf, designStore } from "../store/useDesign";
import { scenarioStore } from "../store/useScenario";
import { createApi } from "./api";
import { passBotCheck } from "./botCheck";
import type { Situation } from "./facts";
import { pick, questionsFor } from "./questions";
import { createTutorStore, type TutorState } from "./store";

/** One session for the tab: the tutor and Draft a design share it and its daily limit (D34d). */
export const api = createApi(passBotCheck);

/** The pad as it is now; in a scenario, with its step's goals (D35e). */
function situation(): Situation {
  const { model, result } = analysisOf(designStore.getState());
  const active = scenarioStore.getState().active;
  if (!active) return { model, result };
  const step = SCENARIOS.find((s) => s.id === active.id)?.steps[active.step];
  return { model, result, goals: step ? gradeStep(model, step).results.map((r) => `${r.goal} (${r.pass ? "met" : "not met"}: ${r.detail})`) : [] };
}

/** This tab's conversation. LangGraph.js is downloaded with the first question (D34a). */
export const tutorStore = createTutorStore(
  async (q) => {
    const now = situation();
    const { ask } = await import("./graph");
    return ask({ ...q, situation: now, call: (messages, signal) => api(messages, now.goals ? "scenario" : "sandbox", signal) });
  },
  // D36: code chooses the questions from the pad as it is now; the AI only rewords them.
  async ({ start, signal }) => {
    const now = situation();
    const { questions, next } = pick(questionsFor(now), start);
    if (!questions.length) return { shown: [{ text: "There is nothing to ask about yet. Finish the design so the engine has results, then ask again." }], next, told: { text: "", figures: [] } };
    const { wordQuestions } = await import("./graph");
    const texts = await wordQuestions({ questions, nodes: now.model.nodes, signal, exercise: Boolean(now.goals), call: (messages, s) => api(messages, now.goals ? "scenario" : "sandbox", s) });
    return {
      shown: questions.map((q, i) => ({ text: texts[i]!, ...(q.comparison ? { comparison: q.comparison } : {}), ...(q.note ? { note: q.note } : {}) })),
      next,
      told: { text: questions.map((q) => q.facts.text).join("\n"), figures: questions.flatMap((q) => q.facts.figures) },
    };
  },
);

// Another design on the pad: the old conversation is about something else (D35f).
designStore.subscribe((s, prev) => {
  if (s.opened !== prev.opened) tutorStore.getState().clear();
});

export function useTutor<T>(selector: (state: TutorState) => T): T {
  return useStore(tutorStore, selector);
}
