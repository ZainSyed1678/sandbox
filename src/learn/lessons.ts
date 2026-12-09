// D29: lessons for the Learn page. Every number a lesson shows is filled in from the engine (D29b).
import type { AnalysisResult, Model } from "../engine/types";
import { num, pct, share, total, usd } from "../components/describe";
import { analyseAt, modelAt } from "../scenarios/scenarios";
import { parseDocument } from "../store/document";

export { modelAt };

/** D29a. `users` absent: the document's own count. */
export interface Stop {
  title: string;
  text: string;
  highlight: string[];
  users?: number;
  kill?: string[];
}

/** D29a. `document` is a D23 document, untrusted until parsed; always shown read-only. */
export interface Lesson {
  id: string;
  title: string;
  summary: string;
  document: unknown;
  stops: Stop[];
}

export type StopView = { ok: true; model: Model; result: AnalysisResult; text: string } | { ok: false; problem: string };

/** D29b: the closed set. `true`: the placeholder names a component. */
const LIVE = { users: false, success: false, cost: false, load: true, offered: true } as const;
const PLACEHOLDER = /\{(\w+)(?::([\w-]+))?\}/g;

function fill(model: Model, r: AnalysisResult, name: string, id: string | undefined): string | null {
  const res = id === undefined ? undefined : r.nodes[id];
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
    default:
      return null;
  }
}

/** D29a/b: the stop's model, its analysis and its text with live values filled. Never throws. */
export function stopAt(model: Model, stop: Stop): StopView {
  const users = stop.users ?? model.settings.totalUsers;
  const r = analyseAt(model, users, stop.kill);
  if ("pass" in r) return { ok: false, problem: r.detail };
  const m = modelAt(model, users, stop.kill);
  const text = stop.text.replace(PLACEHOLDER, (token, name: string, id?: string) => fill(m, r, name, id) ?? token);
  return { ok: true, model: m, result: r, text };
}

/** D29c: every problem in a lesson; empty when it can ship. */
export function validateLesson(lesson: Lesson): string[] {
  const parsed = parseDocument(JSON.stringify(lesson.document));
  if (!parsed.ok) return [`The document doesn't open (${parsed.errors.map((e) => e.code).join(", ")}).`];
  if (lesson.stops.length === 0) return ["The lesson has no stops."];
  const model = parsed.doc.model;
  const has = (id: string) => model.nodes.some((n) => n.id === id);
  const problems: string[] = [];
  lesson.stops.forEach((stop, i) => {
    const own: string[] = [];
    for (const id of stop.highlight) if (!has(id)) own.push(`highlights ${id}, which isn't in the design.`);
    for (const id of stop.kill ?? []) if (!has(id)) own.push(`kills ${id}, which isn't in the design.`);
    for (const [token, name, id] of stop.text.matchAll(PLACEHOLDER)) {
      if (!(name! in LIVE)) own.push(`${token} isn't a live value.`);
      else if (LIVE[name as keyof typeof LIVE] && id === undefined) own.push(`${token} needs a component id.`);
      else if (!LIVE[name as keyof typeof LIVE] && id !== undefined) own.push(`${token} doesn't take a component id.`);
      else if (id !== undefined && !has(id)) own.push(`${token} names ${id}, which isn't in the design.`);
    }
    if (own.length === 0) {
      const view = stopAt(model, stop);
      if (!view.ok) own.push(view.problem);
    }
    problems.push(...own.map((p) => `Stop ${i + 1} ("${stop.title}"): ${p}`));
  });
  return problems;
}
