// D28d: which scenario is being played, which step, how many hints are shown, and what is finished.
import { createStore } from "zustand/vanilla";
import type { Scenario } from "../scenarios/scenarios";
import { parseDocument, type SavedDocument } from "./document";

export interface Active {
  id: string;
  /** 0-based; equal to the number of steps once the scenario is complete. */
  step: number;
  hints: number;
  /** The student's own design while the reference solution is open. */
  kept: SavedDocument | null;
}

export interface Progress {
  active: Active | null;
  /** Ascending, unique. */
  finished: string[];
}

export interface ScenarioState extends Progress {
  start: (id: string) => void;
  showHint: () => void;
  /** The caller checks the step is done (D28a); refused while comparing. */
  nextStep: () => void;
  compare: (own: SavedDocument) => void;
  /** The kept design, now cleared; null if nothing was kept. */
  back: () => SavedDocument | null;
  leave: () => void;
  restore: (progress: Progress) => void;
}

export const SCENARIO_KEY = "sds:scenario";

export function createScenarioStore(scenarios: Scenario[]) {
  const byId = (id: string) => scenarios.find((s) => s.id === id);
  return createStore<ScenarioState>()((set, get) => ({
    active: null,
    finished: [],
    start: (id) => {
      if (byId(id)) set({ active: { id, step: 0, hints: 0, kept: null } });
    },
    showHint: () => {
      const a = get().active;
      const hints = a && byId(a.id)!.steps[a.step]?.hints.length;
      if (a && hints) set({ active: { ...a, hints: Math.min(a.hints + 1, hints) } });
    },
    nextStep: () => {
      const a = get().active;
      if (!a || a.kept) return;
      const steps = byId(a.id)!.steps.length;
      if (a.step >= steps) return;
      const step = a.step + 1;
      set((s) => ({
        active: { ...a, step, hints: 0 },
        finished: step === steps ? [...new Set([...s.finished, a.id])].sort() : s.finished,
      }));
    },
    compare: (own) => {
      const a = get().active;
      if (a && !a.kept) set({ active: { ...a, kept: own } });
    },
    back: () => {
      const a = get().active;
      if (!a?.kept) return null;
      set({ active: { ...a, kept: null } });
      return a.kept;
    },
    leave: () => set({ active: null }),
    restore: (progress) => set(progress),
  }));
}

/** D28d: saved progress, read leniently. Anything that doesn't fit the shipped scenarios is dropped. */
export function parseProgress(text: string, scenarios: Scenario[]): Progress {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { active: null, finished: [] };
  }
  const obj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
  if (!obj(raw)) return { active: null, finished: [] };
  const known = new Set(scenarios.map((s) => s.id));
  const finished = Array.isArray(raw.finished) ? [...new Set(raw.finished.filter((id): id is string => typeof id === "string" && known.has(id)))].sort() : [];
  const a = raw.active;
  const scenario = obj(a) && typeof a.id === "string" ? scenarios.find((s) => s.id === a.id) : undefined;
  if (!obj(a) || !scenario) return { active: null, finished };
  const step = a.step;
  if (!(Number.isInteger(step) && (step as number) >= 0 && (step as number) <= scenario.steps.length)) return { active: null, finished };
  const allowed = scenario.steps[step as number]?.hints.length ?? 0;
  const hints = Number.isInteger(a.hints) && (a.hints as number) >= 0 ? Math.min(a.hints as number, allowed) : 0;
  const parsed = a.kept === null || a.kept === undefined ? null : parseDocument(JSON.stringify(a.kept));
  const kept = parsed?.ok ? parsed.doc : null;
  return { active: { id: scenario.id, step: step as number, hints, kept }, finished };
}
