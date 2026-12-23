// D35c: every number in an answer must be one the engine gave, about the component named nearest before it.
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
  search: /\bsearch\b|\bElasticsearch\b/i,
  cache: /\bcaches?\b/i,
  objectStorage: /\b(object )?storage\b/i,
  queue: /\bqueues?\b/i,
  topic: /\btopics?\b|\bpub\/?sub\b/i,
  limiter: /\b(?:rate[- ])?limiters?\b/i,
  external: /\bexternal services?\b|\bproviders?\b|\bthird[- ]part(?:y|ies)\b/i,
};

export const naming = (id: string) => new RegExp(`(?<!\\w)${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`, "g");
const blank = (text: string, ids: string[]) =>
  [...ids].sort((a, b) => b.length - a.length).reduce((t, id) => t.replace(naming(id), (m) => " ".repeat(m.length)), text);

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SCALES: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6 };
const WORD = `(?:${[...SMALL, ...TENS, ...Object.keys(SCALES)].join("|")})`;
const GAP = String.raw`[\s\-\u2010\u2011]+`;
const SPELLED = new RegExp(String.raw`\b${WORD}(?:(?:${GAP}|(?<=hundred|thousand|million)\s+and\s+)${WORD})*\b(?=(\s?%|${GAP}(?:percent|ms|milliseconds?|dollars?)\b)?)`, "gi");

/** "eighty-three percent" ⇒ "83 percent". Below 20 only with a unit: "one of the servers" is not a figure. */
export const inDigits = (text: string) =>
  text.replace(SPELLED, (words: string, unit: string | undefined) => {
    let total = 0;
    let group = 0;
    for (const w of words.toLowerCase().split(/[^a-z]+/)) {
      const scale = SCALES[w];
      if (scale === 100) group = (group || 1) * 100;
      else if (scale) [total, group] = [total + (group || 1) * scale, 0];
      else if (TENS.includes(w)) group += (TENS.indexOf(w) + 2) * 10;
      else if (w !== "and") group += SMALL.indexOf(w);
    }
    const value = total + group;
    return unit || value >= 20 ? String(value) : words;
  });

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

/** The components named in a sentence, by id or kind, with where each mention starts. */
export function mentions(sentence: string, parts: Part[], added: string[]) {
  return [
    ...parts.flatMap((p) => [...sentence.matchAll(naming(p.id)), ...sentence.matchAll(new RegExp(KIND[p.type].source, "gi"))].map((m) => ({ at: m.index, id: p.id }))),
    ...added.flatMap((id) => [...sentence.matchAll(naming(id))].map((m) => ({ at: m.index, id }))),
  ];
}
const unique = (ids: string[]) => [...new Set(ids)];

/** Every reason the answer can't be shown; empty ⇒ it can. Worded for the model, which gets them back to correct. */
export function checkAnswer(answer: string, figures: Figure[], parts: Part[], question: string): string[] {
  const added = addedIds(figures, parts);
  const ids = [...parts.map((p) => p.id), ...added];
  const asked = numbersIn(inDigits(question), ids);
  const problems: string[] = [];
  let last: string[] = [];
  const text = inDigits(answer).replace(/[*_`]+/g, "").replace(/^\s*\d+[.)]\s+/gm, "");
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const named = mentions(sentence, parts, added);
    if (named.length) last = unique(named.map((m) => m.id)); // a sentence that names none is about the one before it
    for (const n of numbersIn(sentence, ids)) {
      const known = figures.filter((f) => same(f, n));
      const before = named.filter((m) => m.at < n.before.length);
      const nearest = Math.max(...before.map((m) => m.at));
      const owners = before.length ? unique(before.filter((m) => m.at === nearest).map((m) => m.id)) : last;
      const matches = n.outcome ? known.filter((f) => f.outcome === n.outcome) : known;
      if (matches.some((f) => f.about.length === 0 || f.about.some((id) => owners.includes(id)))) continue;
      if (DENIES.test(n.before) && asked.some((a) => same(a, n))) continue;
      problems.push(
        matches.length
          ? `${n.shown} is a figure for ${unique(matches.flatMap((f) => f.about)).join(", ")}, ${owners.length ? `but here it reads as ${owners.join(", ")}'s` : "and the sentence doesn't name it"}`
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
