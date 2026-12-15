// D35c: every number in an answer must be one the engine gave, about the component the sentence names.
import type { ModelNode } from "../engine/types";

export type Unit = "%" | "ms" | "$" | "";
/** A figure the model was given. `about`: component ids; empty ⇒ the whole design. */
export interface Figure {
  value: number;
  unit: Unit;
  about: string[];
  outcome: Outcome;
}
/** Which share of requests a percentage is, when the words after it say so. */
type Outcome = "succeed" | "fail" | null;
type Part = Pick<ModelNode, "id" | "type">;

// A number standing on its own: digits inside a word or an id (api1, p95) don't count.
const NUMBER = /(?<![\w.])(\$?)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s?(%|percent\b|ms\b|milliseconds?\b|dollars?\b)|([km])\b|(st|nd|rd|th)\b)?/gi;

/** How an answer may name a component without its id. */
export const KIND: Record<ModelNode["type"], RegExp> = {
  client: /\bclients?\b/i,
  dns: /\bDNS\b/i,
  lb: /\bload balancers?\b/i,
  cdn: /\bCDN\b/i,
  gateway: /\bgateways?\b/i,
  api: /\bAPIs?\b|\bservers?\b/i,
  worker: /\bworkers?\b/i,
  sql: /\bdatabases?\b|\bDBs?\b|\bSQL\b|\breplicas?\b|\bprimary\b/i,
  nosql: /\bdatabases?\b|\bDBs?\b|\bNoSQL\b/i,
  cache: /\bcaches?\b/i,
  objectStorage: /\b(object )?storage\b/i,
  queue: /\bqueues?\b/i,
};

export const naming = (id: string) => new RegExp(`(?<!\\w)${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`, "g");
const blank = (text: string, ids: string[]) =>
  [...ids].sort((a, b) => b.length - a.length).reduce((t, id) => t.replace(naming(id), (m) => " ".repeat(m.length)), text);

interface Found {
  value: number;
  unit: Unit;
  shown: string;
  before: string;
  outcome: Outcome;
}
/** "83% of your requests still fail" ⇒ fail. Only words right after the number count: "at 120%, so requests fail" says nothing about it. */
const OUTCOME = /^\s*(?:of\s+(?:[a-z']+\s+){1,4}?)?(?:(?:still|will|would|now|then)\s+)*(succeed|fail)/i;
export function numbersIn(text: string, ids: string[]): Found[] {
  const clean = blank(text, ids);
  return [...clean.matchAll(NUMBER)].flatMap((m) => {
    const [shown, dollar, digits, word = "", thousand, ordinal] = m;
    if (ordinal) return [];
    const scale = !thousand ? 1 : thousand.toLowerCase() === "k" ? 1e3 : 1e6;
    const unit: Unit = dollar || /^d/i.test(word) ? "$" : /^(%|p)/i.test(word) ? "%" : word ? "ms" : "";
    return [{ value: Number(digits!.replace(/,/g, "")) * scale, unit, shown: shown.trim(), before: clean.slice(0, m.index), outcome: (OUTCOME.exec(clean.slice(m.index + shown.length))?.[1]?.toLowerCase() ?? null) as Outcome }];
  });
}

/** The figures in a line the model is given: read from the text itself, so the two can't drift apart. */
export const figuresIn = (text: string, about: string[], ids: string[]): Figure[] => numbersIn(text, ids).map(({ value, unit, outcome }) => ({ value, unit, about, outcome }));

/** D36j: parts only another version has, such as the cache of "With a cache". Named by id only, never by kind. */
export const addedIds = (figures: Figure[], parts: Part[]) => [...new Set(figures.flatMap((f) => f.about))].filter((id) => !parts.some((p) => p.id === id));

export const same = (a: { value: number; unit: Unit }, b: { value: number; unit: Unit }) => a.unit === b.unit && Math.abs(a.value - b.value) < 1e-9;
export const DENIES = /\b(not|isn't|never)\s+((only|just|really|actually)\s+)?(at\s+)?$/i;

/** Every reason the answer can't be shown; empty ⇒ it can. Worded for the model, which gets them back to correct. */
export function checkAnswer(answer: string, figures: Figure[], parts: Part[], question: string): string[] {
  const added = addedIds(figures, parts);
  const ids = [...parts.map((p) => p.id), ...added];
  const asked = numbersIn(question, ids);
  const problems: string[] = [];
  let named: string[] = [];
  const text = answer.replace(/[*_`]+/g, "").replace(/^\s*\d+[.)]\s+/gm, "");
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const here = [...parts.filter((p) => sentence.search(naming(p.id)) >= 0 || KIND[p.type].test(sentence)).map((p) => p.id), ...added.filter((id) => sentence.search(naming(id)) >= 0)];
    if (here.length) named = here; // a sentence that names none is about the one before it
    for (const n of numbersIn(sentence, ids)) {
      const known = figures.filter((f) => same(f, n));
      const matches = n.outcome ? known.filter((f) => f.outcome === n.outcome) : known;
      if (matches.some((f) => f.about.length === 0 || f.about.some((id) => named.includes(id)))) continue;
      if (DENIES.test(n.before) && asked.some((a) => same(a, n))) continue;
      problems.push(
        matches.length
          ? `${n.shown} is a figure for ${[...new Set(matches.flatMap((f) => f.about))].join(", ")}, and the sentence doesn't name it`
          : known.length
            ? `${n.shown} is not the share that ${n.outcome === "fail" ? "fails" : "succeeds"}`
            : `${n.shown} is not a figure from the engine`,
      );
    }
  }
  return problems;
}

// M34 (D35e, D37k): in an exercise the prompt says never to name the fix, and once GLM still did
// ("Try adding a second API server"). Code refuses such an answer, as it refuses a wrong number.
const PART = String.raw`(?:servers?|instances?|replicas?|caches?|workers?|queues?|databases?|load balancers?|CDNs?|copies|copy|[a-z]+\d+)`;
const CHANGE = String.raw`(?:add(?:s|ed|ing)?|another|second|third|fourth|more|extra|additional|scal(?:e|ing) (?:up|out)|increas(?:e|ing)|doubl(?:e|ing)|upgrad(?:e|ing)|remov(?:e|ing)|delet(?:e|ing)|drop(?:ping)?|fewer|smaller|bigger|larger|put(?:ting)?|plac(?:e|ing)|introduc(?:e|ing)|giv(?:e|ing))`;
const FILLER = String.raw`(?:a|an|the|one|its|their|it|them|new|read|api|more|extra|another|second|third|larger|bigger|smaller|medium|large|small|each)`;
const COUNT = String.raw`(?:(?!1\b)\d+|two|three|four|five|six|seven|eight|nine|ten)`;
const FIXES = [
  new RegExp(String.raw`\b${CHANGE}\s+(?:${FILLER}\s+){0,3}${PART}\b`, "gi"),
  new RegExp(String.raw`\b(?:need|needs|needed|use|using|with|try|trying)\s+(?:only\s+|just\s+)?${COUNT}\s+(?:more\s+|extra\s+)?${PART}\b`, "gi"),
];

/** What an answer says to change, quoted; empty ⇒ it only hints. Used only in an exercise. */
export function namesAFix(text: string): string[] {
  const clean = text.replace(/[*_`]+/g, "");
  return [...new Set(FIXES.flatMap((re) => [...clean.matchAll(re)].map((m) => m[0])))];
}
