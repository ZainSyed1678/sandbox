import { useStore } from "zustand";
import { SCENARIOS } from "../scenarios";
import { gradeStep } from "../scenarios/scenarios";
import { analysisOf, designStore } from "../store/useDesign";
import { scenarioStore } from "../store/useScenario";
import { createApi } from "./api";
import { passBotCheck } from "./botCheck";
import type { Situation } from "./facts";
import { createTutorStore, type TutorState } from "./store";

const api = createApi(passBotCheck);

/** The pad as it is now; in a scenario, with its step's goals (D35e). */
function situation(): Situation {
  const { model, result } = analysisOf(designStore.getState());
  const active = scenarioStore.getState().active;
  if (!active) return { model, result };
  const step = SCENARIOS.find((s) => s.id === active.id)?.steps[active.step];
  return { model, result, goals: step ? gradeStep(model, step).results.map((r) => `${r.goal} (${r.pass ? "met" : "not met"}: ${r.detail})`) : [] };
}

/** This tab's conversation. LangGraph.js is downloaded with the first question (D34a). */
export const tutorStore = createTutorStore(async (q) => {
  const now = situation();
  const { ask } = await import("./graph");
  return ask({ ...q, situation: now, call: (messages, signal) => api(messages, now.goals ? "scenario" : "sandbox", signal) });
});

// Another design on the pad: the old conversation is about something else (D35f).
designStore.subscribe((s, prev) => {
  if (s.opened !== prev.opened) tutorStore.getState().clear();
});

export function useTutor<T>(selector: (state: TutorState) => T): T {
  return useStore(tutorStore, selector);
}
