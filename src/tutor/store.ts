// D35f: the conversation, in memory only, and the questions offered on an empty one.
import { createStore } from "zustand/vanilla";
import { num, TARGET } from "../components/describe";
import type { Model, Result } from "../engine/types";
import { TutorError, type TutorCode } from "./api";
import type { Comparison, Told } from "./facts";
import type { Answer, Exchange } from "./graph";

/** A question the tutor put to the student (D36). */
export interface Shown {
  text: string;
  comparison?: Comparison;
  note?: string;
}
/** One press of Question my design: what to show, where the next press starts, and the figures the questions used. */
export interface Asked {
  shown: Shown[];
  next: number;
  told: Told;
}
export interface Item {
  id: number;
  /** Empty for the tutor's own questions. */
  question: string;
  answer: Answer | null;
  error: TutorCode | null;
  asked?: Shown[];
  told?: Told;
}
export interface TutorState {
  items: Item[];
  busy: boolean;
  send: (question: string) => Promise<void>;
  /** D36: Question my design, the next 3. */
  question: () => Promise<void>;
  stop: () => void;
  clear: () => void;
}
type Asker = (q: { question: string; history: Exchange[]; signal: AbortSignal }) => Promise<Answer>;
type Questioner = (q: { start: number; signal: AbortSignal }) => Promise<Asked>;

/** D36a, j: a press of Question my design as one turn of the conversation, with the figures behind its questions. */
export const pressedExchange = (texts: string[], told: Told): Exchange => ({
  question: "Question my design",
  answer: [...texts, "The engine's figures for these questions:", told.text].join("\n"),
  tested: [],
  figures: told.figures,
  pressed: true,
});

export function createTutorStore(asker: Asker, questioner?: Questioner) {
  let current: AbortController | null = null;
  let nextId = 1;
  let nextQuestion = 0;
  return createStore<TutorState>()((set, get) => ({
    items: [],
    busy: false,
    send: async (question) => {
      if (get().busy) return;
      const id = nextId++;
      const mine = new AbortController();
      current = mine;
      const history = get().items.flatMap((i): Exchange[] => {
        if (i.asked && i.told) return [pressedExchange(i.asked.map((a) => a.text), i.told)];
        return i.answer ? [{ question: i.question, answer: i.answer.text, tested: i.answer.comparisons.map((c) => c.title) }] : [];
      });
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
    question: async () => {
      if (get().busy || !questioner) return;
      const id = nextId++;
      const mine = new AbortController();
      current = mine;
      set((s) => ({ busy: true, items: [...s.items, { id, question: "", answer: null, error: null }] }));
      try {
        const asked = await questioner({ start: nextQuestion, signal: mine.signal });
        if (current !== mine) return; // stopped or cleared meanwhile
        current = null;
        nextQuestion = asked.next;
        set((s) => ({ busy: false, items: s.items.map((i) => (i.id === id ? { ...i, asked: asked.shown, told: asked.told } : i)) }));
      } catch {
        if (current !== mine) return;
        current = null;
        set((s) => ({ busy: false, items: s.items.map((i) => (i.id === id ? { ...i, error: "AI_UNAVAILABLE" } : i)) }));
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
      nextQuestion = 0;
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
