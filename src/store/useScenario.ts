import { useStore } from "zustand";
import { SCENARIOS } from "../scenarios";
import { createScenarioStore, type ScenarioState } from "./scenario";

/** D28d: the scenario being played in this tab. */
export const scenarioStore = createScenarioStore(SCENARIOS);

export function useScenario<T>(selector: (state: ScenarioState) => T): T {
  return useStore(scenarioStore, selector);
}
