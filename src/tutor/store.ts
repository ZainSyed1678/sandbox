// D35f: the conversation, in memory only, and the questions offered on an empty one.
import { createStore } from "zustand/vanilla";
import { num, TARGET } from "../components/describe";
import type { Model, Result } from "../engine/types";
import { TutorError, type TutorCode } from "./api";
import type { Answer, Exchange } from "./graph";

export interface Item {
  id: number;
  question: string;
  answer: Answer | null;
  error: TutorCode | null;
}
export interface TutorState {
  items: Item[];
  busy: boolean;
  send: (question: string) => Promise<void>;
  stop: () => void;
  clear: () => void;
}
type Asker = (q: { question: string; history: Exchange[]; signal: AbortSignal }) => Promise<Answer>;

export function createTutorStore(asker: Asker) {
  let current: AbortController | null = null;
  let nextId = 1;
  return createStore<TutorState>()((set, get) => ({
    items: [],
    busy: false,
    send: async (question) => {
      if (get().busy) return;
      const id = nextId++;
      const mine = new AbortController();
      current = mine;
      const history = get().items.flatMap((i): Exchange[] =>
        i.answer ? [{ question: i.question, answer: i.answer.text, tested: i.answer.comparisons.map((c) => c.title) }] : [],
      );
      set((s) => ({ busy: true, items: [...s.items, { id, question, answer: null, error: null }] }));
      const settle = (patch: Partial<Item>) => {
        if (current !== mine) return; // stopped or cleared meanwhile
        current = null;
        set((s) => ({ busy: false, items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
      };
      try {
        settle({ answer: await asker({ question, history, signal: mine.signal }) });
      } catch (e) {
        settle({ error: e instanceof TutorError ? e.code : "AI_UNAVAILABLE" });
      }
    },
    stop: () => {
      if (!current) return;
      current.abort();
      current = null;
      set((s) => ({ busy: false, items: s.items.map((i) => (i.answer || i.error ? i : { ...i, error: "STOPPED" })) }));
    },
    clear: () => {
      current?.abort();
      current = null;
      set({ items: [], busy: false });
    },
  }));
}

/** Up to 3 questions that fit what the engine found. */
export function starters(model: Model, r: Result): string[] {
  if (r.status !== "ok") return ["What is missing from my design?"];
  const s = r.overall.successCombined;
  const load = r.bottlenecks.current?.offeredLoad ?? 0;
  const spof = r.spofs[0];
  return [
    ...(s !== null && s < 1 - 1e-9 ? ["Why do my requests fail?"]
      : load > 1 ? ["Every user succeeds, so is everything fine?"]
      : load >= TARGET ? ["Which part breaks first as I grow?"] : []),
    ...(spof ? [`What happens if ${spof.part === "primary" ? `${spof.nodeId}'s primary` : spof.nodeId} goes down?`] : []),
    ...(model.settings.totalUsers > 0 ? [`What happens with ${num(model.settings.totalUsers * 2)} users?`] : []),
  ].slice(0, 3);
}
