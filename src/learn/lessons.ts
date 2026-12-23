// D29: lessons for the Learn page. Every number a lesson shows is filled in from the engine (D29b).
import type { AnalysisResult, Model } from "../engine/types";
import { latencyText, num, outcomeShares, pct, share, total, usd } from "../components/describe";
import { analyseAt, modelAt } from "../scenarios/scenarios";
import { parseDocument, type SavedDocument } from "../store/document";

export { modelAt };

/** D29a. `users` absent: the document's own count. */
export interface Stop {
  title: string;
  text: string;
  highlight: string[];
  users?: number;
  kill?: string[];
  /** D31d: SQL nodes whose primary is down (the replicas keep running). */
  primaryDown?: string[];
}

/** D29a. `document` is a D23 document, untrusted until parsed; always shown read-only. */
export interface Lesson {
  id: string;
  title: string;
  summary: string;
  document: unknown;
  stops: Stop[];
  /** D41b: what an app lesson is based on. Its presence puts the lesson under Popular apps. */
  source?: { label: string; url: string };
}

export type StopView = { ok: true; model: Model; result: AnalysisResult; text: string } | { ok: false; problem: string };

/** D29b: the closed set. `true`: the placeholder names a component. D40i: `served`, `throttled` and `latency` are one client's own. */
const LIVE = { users: false, success: false, cost: false, load: true, offered: true, served: true, throttled: true, latency: true } as const;
const CLIENT_ONLY = ["served", "throttled", "latency"];
const PLACEHOLDER = /\{(\w+)(?::([\w-]+))?\}/g;

function fill(model: Model, r: AnalysisResult, name: string, id: string | undefined): string | null {
  const res = id === undefined ? undefined : r.nodes[id];
  const client = id === undefined ? undefined : r.clients[id];
  switch (name) {
    case "users":
      return num(model.settings.totalUsers);
    case "success":
      return r.overall.successCombined === null ? "n/a" : share(r.overall.successCombined);
    case "cost":
      return usd(r.cost.monthlyUsd);
    case "load":
      return res ? (res.status === "down" ? "down" : pct(res.offeredLoad)) : null;
    case "offered":
      return res ? num(total(res.offered)) : null;
    case "served":
      return client ? (client.successCombined === null ? "n/a" : share(client.successCombined)) : null;
    case "throttled":
      return client ? outcomeShares(client).throttled : null;
    case "latency":
      return client ? latencyText(client) : null;
    default:
      return null;
  }
}

/** D29b: a text with its live values filled in from one analysis. */
export const fillText = (model: Model, r: AnalysisResult, text: string): string =>
  text.replace(PLACEHOLDER, (token, name: string, id?: string) => fill(model, r, name, id) ?? token);

/** D29a/b: the stop's model, its analysis and its text with live values filled. Never throws. */
export function stopAt(model: Model, stop: Stop): StopView {
  const users = stop.users ?? model.settings.totalUsers;
  const r = analyseAt(model, users, stop.kill, stop.primaryDown);
  if ("pass" in r) return { ok: false, problem: r.detail };
  const m = modelAt(model, users, stop.kill, stop.primaryDown);
  return { ok: true, model: m, result: r, text: fillText(m, r, stop.text) };
}

/** D29c: every problem in a lesson; empty when it can ship. */
export function validateLesson(lesson: Lesson): string[] {
  const parsed = parseDocument(JSON.stringify(lesson.document));
  if (!parsed.ok) return [`The document doesn't open (${parsed.errors.map((e) => e.code).join(", ")}).`];
  if (lesson.stops.length === 0) return ["The lesson has no stops."];
  const model = parsed.doc.model;
  const has = (id: string) => model.nodes.some((n) => n.id === id);
  const problems: string[] = [];
  if (lesson.source && !lesson.source.url.startsWith("https://")) problems.push("The source isn't an https link.");
  lesson.stops.forEach((stop, i) => {
    const own: string[] = [];
    for (const id of stop.highlight) if (!has(id)) own.push(`highlights ${id}, which isn't in the design.`);
    for (const id of stop.kill ?? []) if (!has(id)) own.push(`kills ${id}, which isn't in the design.`);
    for (const id of stop.primaryDown ?? []) if (!model.nodes.some((n) => n.id === id && n.type === "sql")) own.push(`takes down ${id}'s primary, but ${id} isn't a SQL database in the design.`);
    for (const [token, name, id] of stop.text.matchAll(PLACEHOLDER)) {
      if (!(name! in LIVE)) own.push(`${token} isn't a live value.`);
      else if (LIVE[name as keyof typeof LIVE] && id === undefined) own.push(`${token} needs a component id.`);
      else if (!LIVE[name as keyof typeof LIVE] && id !== undefined) own.push(`${token} doesn't take a component id.`);
      else if (id !== undefined && !has(id)) own.push(`${token} names ${id}, which isn't in the design.`);
      else if (CLIENT_ONLY.includes(name!) && model.nodes.find((n) => n.id === id)!.type !== "client") own.push(`${token} needs a client, and ${id} isn't one.`);
    }
    if (own.length === 0) {
      const view = stopAt(model, stop);
      if (!view.ok) own.push(view.problem);
    }
    problems.push(...own.map((p) => `Stop ${i + 1} ("${stop.title}"): ${p}`));
  });
  return problems;
}

/** D29f: what the Learn pad shows at stop `index`: the stop's model with the lesson's layout, read-only, without the document's notes. */
export function padAt(lesson: Lesson, index: number): { ok: true; doc: SavedDocument; result: AnalysisResult; text: string } | { ok: false; problem: string } {
  const parsed = parseDocument(JSON.stringify(lesson.document));
  if (!parsed.ok) return { ok: false, problem: "The lesson's design doesn't open." };
  const stop = lesson.stops[index];
  if (!stop) return { ok: false, problem: "The lesson has no such stop." };
  const view = stopAt(parsed.doc.model, stop);
  if (!view.ok) return view;
  return { ok: true, doc: { ...parsed.doc, model: view.model, layout: { ...parsed.doc.layout, notes: [], readOnly: true } }, result: view.result, text: view.text };
}

/** D29f: the stop's users and failures in words: "4,000 users, api1 down" (D31d: "db1's primary down"). */
export function situation(model: Model): string {
  const down = model.nodes.flatMap((n) => ("killed" in n && n.killed ? [n.id] : n.type === "sql" && n.primaryKilled ? [`${n.id}'s primary`] : []));
  const list = down.length <= 1 ? down.join("") : `${down.slice(0, -1).join(", ")} and ${down.at(-1)}`;
  return `${num(model.settings.totalUsers)} users${down.length ? `, ${list} down` : ""}`;
}

/** D29f: the lesson named by the URL fragment, or the first. */
export function lessonFromHash(hash: string, lessons: Lesson[]): Lesson {
  const id = hash.replace(/^#/, "");
  return lessons.find((l) => l.id === id) ?? lessons[0]!;
}
