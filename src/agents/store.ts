// D38(a, e): the Draft a design form, its progress, and the preview over the pad. No page code: the panel reads this.
import { createStore } from "zustand/vanilla";
import type { Active } from "../store/scenario";
import type { SavedDocument } from "../store/document";
import { TutorError, type TutorCode } from "../tutor/api";
import type { Wanted } from "./checks";
import type { DraftResult } from "./draft";

export interface Fields {
  description: string;
  users: string;
  highAvailability: boolean;
  budget: string;
}

export const MAX_DESCRIPTION = 300;
const MAX_USERS = 1_000_000;

/** D38(a): the form as typed. Commas and a leading $ are allowed; every problem is listed at once. */
export function readForm(f: Fields): { ok: true; description: string; wanted: Wanted } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const description = f.description.trim();
  if (!description) errors.push("Say what the app does.");
  else if (description.length > MAX_DESCRIPTION) errors.push(`Say what the app does in at most ${MAX_DESCRIPTION} characters.`);

  const plain = (s: string) => s.trim().replace(/^\$/, "").replace(/,/g, "");
  const users = Number(plain(f.users));
  if (!plain(f.users) || !Number.isInteger(users) || users < 1 || users > MAX_USERS) errors.push("Users must be a whole number from 1 to 1,000,000.");

  const budgetText = plain(f.budget);
  const budget = Number(budgetText);
  if (budgetText && !(Number.isFinite(budget) && budget > 0)) errors.push("The budget must be a number of dollars above 0, or left empty.");

  if (errors.length) return { ok: false, errors };
  return { ok: true, description, wanted: { users, highAvailability: f.highAvailability, ...(budgetText ? { budget } : {}) } };
}

/** D38(a): drafting inside a scenario would solve the exercise. */
export const draftOffered = (active: Active | null) => active === null;

export type Drafter = (description: string, wanted: Wanted, opts: { signal: AbortSignal; onProgress: (call: number) => void }) => Promise<DraftResult>;

export interface DraftState {
  open: boolean;
  fields: Fields;
  /** Which model call is running ("Checking draft 2 of 4"); null when idle. */
  call: number | null;
  /** The last finished draft: what the panel shows. */
  result: DraftResult | null;
  /** Why the last draft never got an answer (the bot check, Stop). */
  error: TutorCode | null;
  /** The student's own design while a draft is previewed. */
  kept: SavedDocument | null;
  toggle: () => void;
  setFields: (patch: Partial<Fields>) => void;
  /** Resolves with the draft to open read-only over the pad, or null when nothing opens. */
  start: (description: string, wanted: Wanted, own: SavedDocument) => Promise<SavedDocument | null>;
  stop: () => void;
  /** Use this design: the draft stays on the pad. */
  use: () => void;
  /** Keep mine: the student's design, to put back exactly. */
  keep: () => SavedDocument | null;
  /** Another design replaced the preview: nothing to go back to. */
  drop: () => void;
}

export function createDraftStore(drafter: Drafter) {
  let controller: AbortController | null = null;
  const closed = { kept: null, result: null, open: false };
  return createStore<DraftState>()((set, get) => ({
    open: false,
    fields: { description: "", users: "1,000", highAvailability: false, budget: "" },
    call: null,
    result: null,
    error: null,
    kept: null,
    toggle: () => {
      if (!get().kept) set((s) => ({ open: !s.open })); // a preview always keeps Use and Keep on screen
    },
    setFields: (patch) => set((s) => ({ fields: { ...s.fields, ...patch } })),
    start: async (description, wanted, own) => {
      if (get().call !== null) return null;
      const mine = (controller = new AbortController());
      set({ call: 1, result: null, error: null });
      try {
        const result = await drafter(description, wanted, { signal: mine.signal, onProgress: (call) => set({ call }) });
        if (!result.best) {
          set({ result });
          return null;
        }
        set((s) => ({ result, kept: s.kept ?? own, open: true }));
        return { ...result.best.doc, layout: { ...result.best.doc.layout, readOnly: true } };
      } catch (e) {
        set({ error: mine.signal.aborted ? "STOPPED" : e instanceof TutorError ? e.code : "AI_UNAVAILABLE" });
        return null;
      } finally {
        if (controller === mine) controller = null;
        set({ call: null });
      }
    },
    stop: () => controller?.abort(),
    use: () => set(closed),
    keep: () => {
      const kept = get().kept;
      set(closed);
      return kept;
    },
    drop: () => set(closed),
  }));
}
