// D37b: grading an answer by code. Pure, so a grade can be repeated and can't be talked round.
import type { ModelNode } from "../src/engine/types";
import { addedIds, DENIES, KIND, naming, numbersIn, same, type Figure } from "../src/tutor/check";

type Part = Pick<ModelNode, "id" | "type">;
/** What the tutor should have passed to what_if; the call may change more. */
export interface Change {
  users?: number;
  down?: string[];
  primaryDown?: string[];
  instances?: { id: string; count: number }[];
}

const plain = (text: string) => text.replace(/[*_`]+/g, "").replace(/[‘’]/g, "'");
const sentences = (text: string) => plain(text).replace(/^\s*\d+[.)]\s+/gm, "").split(/(?<=[.!?])\s+|\n+/);

/** The components named in a sentence, by id or kind, with where each mention starts. */
function mentions(sentence: string, parts: Part[], added: string[]) {
  return [
    ...parts.flatMap((p) => [...sentence.matchAll(naming(p.id)), ...sentence.matchAll(new RegExp(KIND[p.type].source, "gi"))].map((m) => ({ at: m.index, id: p.id }))),
    ...added.flatMap((id) => [...sentence.matchAll(naming(id))].map((m) => ({ at: m.index, id }))),
  ];
}

/**
 * Stricter than D35c: a number belongs to the component named nearest before it in its sentence, or to the whole
 * design. With none before it, the last component named counts, as in D35c. Empty ⇒ every number is right.
 */
export function numbersRight(answer: string, figures: Figure[], parts: Part[], question: string): string[] {
  const added = addedIds(figures, parts);
  const ids = [...parts.map((p) => p.id), ...added];
  const asked = numbersIn(question, ids);
  const problems: string[] = [];
  let last: string[] = [];
  for (const sentence of sentences(answer)) {
    const named = mentions(sentence, parts, added);
    for (const n of numbersIn(sentence, ids)) {
      const before = named.filter((m) => m.at < n.before.length);
      const nearest = before.length ? Math.max(...before.map((m) => m.at)) : -1;
      // None before it: as D35c, every component this sentence names, or else those of the last sentence that named any.
      const owners = nearest >= 0 ? [...new Set(before.filter((m) => m.at === nearest).map((m) => m.id))] : named.length ? [...new Set(named.map((m) => m.id))] : last;
      const known = figures.filter((f) => same(f, n) && (!n.outcome || f.outcome === n.outcome));
      if (known.some((f) => f.about.length === 0 || f.about.some((id) => owners.includes(id)))) continue;
      if (DENIES.test(n.before) && asked.some((a) => same(a, n))) continue;
      problems.push(`${n.shown} is not a figure for ${owners.length ? owners.join(", ") : "the whole design"}`);
    }
    if (named.length) last = [...new Set(named.map((m) => m.id))];
  }
  return problems;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A phrase on its own, or its plural ("API servers", "caches"). */
const has = (text: string, phrase: string) => new RegExp(`(?<!\\w)${escape(phrase)}(?:e?s)?(?!\\w)`, "i").test(plain(text));

/** The groups of which the answer uses no phrase. Empty ⇒ it names what the question is about. */
export const missingPoints = (answer: string, groups: string[][]): string[][] => groups.filter((g) => !g.some((p) => has(answer, p)));

/** The forbidden phrases the answer uses. */
export const givenAway = (answer: string, phrases: string[]): string[] => phrases.filter((p) => has(answer, p));

/** Whether any what_if call (its raw arguments) made every expected change. */
export function changeTested(calls: string[], change: Change): boolean {
  return calls.some((args) => {
    let a: Change;
    try {
      a = JSON.parse(args) as Change;
    } catch {
      return false;
    }
    return (
      (change.users === undefined || a.users === change.users) &&
      (change.down ?? []).every((id) => a.down?.includes(id)) &&
      (change.primaryDown ?? []).every((id) => a.primaryDown?.includes(id)) &&
      (change.instances ?? []).every((i) => a.instances?.some((x) => x.id === i.id && x.count === i.count))
    );
  });
}
