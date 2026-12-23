// D28: scenarios and their goals. Goals are graded on the engine's own numbers, never on the pad's slider or kills.
import { analyze } from "../engine/analyze";
import type { AnalysisResult, Model, ModelNode } from "../engine/types";
import { CATALOG } from "../components/catalog";
import { num, share, total, usd } from "../components/describe";
import { parseDocument } from "../store/document";
import type { NodeType } from "../store/design";

/** D28b: the closed set of checks. */
export type Check =
  | { kind: "success"; users: number; atLeast: number; kill?: string[] }
  | { kind: "cost"; atMost: number }
  | { kind: "noSpof"; users: number }
  | { kind: "noBacklog"; users: number }
  | { kind: "uses"; type: NodeType }
  /** D40m: no EXTERNAL_OVER_LIMIT. Behind a queue, refused calls show in no other goal. */
  | { kind: "noRefused"; users: number }
  /** D40m: each named component is sent every order (a client's write); a queue shared by several gives each only a part. */
  | { kind: "delivered"; users: number; to: string[] };

export interface Step {
  title: string;
  instruction: string;
  goals: Check[];
  hints: string[];
}

/** D28a. `start` and `solution` are D23 documents, untrusted until parsed. */
export interface Scenario {
  id: string;
  title: string;
  kind: "guided" | "challenge";
  brief: string;
  start: unknown;
  solution: unknown;
  steps: Step[];
}

export interface Graded {
  pass: boolean;
  detail: string;
}

const and = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const down = (kill: string[] | undefined) => (kill?.length ? ` with ${and(kill)} down` : "");

/** "a cache", "an API server", "a load balancer": acronyms keep their capitals. */
function aComponent(type: NodeType): string {
  const label = CATALOG[type].label;
  const [first, ...rest] = label.split(" ");
  const word = first === first!.toUpperCase() ? label : [first!.toLowerCase(), ...rest].join(" ");
  return `${/^[AEIOU]/i.test(word) ? "an" : "a"} ${word}`;
}

/** What the goal asks, shown before it is graded. */
export function goalText(check: Check): string {
  switch (check.kind) {
    case "success":
      return `At least ${check.atLeast}% of requests succeed at ${num(check.users)} users${down(check.kill)}`;
    case "cost":
      return `Costs at most ${usd(check.atMost)} a month`;
    case "noSpof":
      return `No single point of failure at ${num(check.users)} users`;
    case "noBacklog":
      return `No queue backlog grows at ${num(check.users)} users`;
    case "uses":
      return `The design has ${aComponent(check.type)}`;
    case "noRefused":
      return `No outside service refuses calls at ${num(check.users)} users`;
    case "delivered":
      return `Every order reaches ${and(check.to)} at ${num(check.users)} users`;
  }
}

/** D28b, D29a: the design with every kill flag removed, `users` users, and only the given kills. */
export function modelAt(model: Model, users: number, kill: string[] = [], primaryDown: string[] = []): Model {
  const nodes = model.nodes.map((n) => {
    const { killed: _k, primaryKilled: _p, ...clean } = n as ModelNode & { killed?: boolean; primaryKilled?: boolean };
    if (kill.includes(n.id)) return { ...clean, killed: true } as ModelNode;
    return (primaryDown.includes(n.id) ? { ...clean, primaryKilled: true } : clean) as ModelNode; // D31d: lesson stops only
  });
  return { ...model, settings: { ...model.settings, totalUsers: users }, nodes };
}

/** D28b: analyse `modelAt`, or say why it can't be graded. */
export function analyseAt(model: Model, users: number, kill: string[] = [], primaryDown: string[] = []): AnalysisResult | Graded {
  const missing = [...kill, ...primaryDown].find((id) => !model.nodes.some((n) => n.id === id));
  if (missing) return { pass: false, detail: `${missing} isn't in the design.` };
  const r = analyze(modelAt(model, users, kill, primaryDown));
  if (r.status === "invalid") return { pass: false, detail: "The design has errors to fix first." };
  // D28b: an unfinished design (D11 notices) can't pass; e.g. an unconnected client still reports 100%.
  if (r.status === "incomplete") return { pass: false, detail: `The design isn't finished: ${r.notices[0]!.message}.` };
  return r;
}

const graded = (x: AnalysisResult | Graded): x is Graded => "pass" in x;

export function checkGoal(model: Model, check: Check): Graded {
  if (check.kind === "uses") {
    const found = model.nodes.filter((n) => n.type === check.type).map((n) => n.id).sort()[0];
    const what = aComponent(check.type).replace(/^an? /, "");
    return found ? { pass: true, detail: `${found} is ${aComponent(check.type)}.` } : { pass: false, detail: `There is no ${what} in the design.` };
  }
  // Cost doesn't depend on users or kills (D9, D20); analysing at the design's own users is enough.
  const r = analyseAt(model, check.kind === "cost" ? model.settings.totalUsers : check.users, check.kind === "success" ? check.kill : []);
  if (graded(r)) return r;
  switch (check.kind) {
    case "success": {
      const s = r.overall.successCombined;
      if (s === null) return { pass: false, detail: `No requests are made at ${num(check.users)} users.` };
      const shown = share(s); // floored as displayed, so the tick and the sentence agree (D28b)
      return { pass: parseInt(shown, 10) >= check.atLeast, detail: `${shown} succeed at ${num(check.users)} users${down(check.kill)}.` };
    }
    case "cost":
      return { pass: r.cost.monthlyUsd <= check.atMost + 1e-9, detail: `It costs ${usd(r.cost.monthlyUsd)} a month.` };
    case "noSpof": {
      if (r.spofs.length === 0) return { pass: true, detail: "Nothing is a single point of failure." };
      const names = r.spofs.map((s) => (s.part === "primary" ? `${s.nodeId}'s primary` : s.nodeId));
      return { pass: false, detail: `${and(names)} ${names.length === 1 ? "is a single point" : "are single points"} of failure.` };
    }
    case "noBacklog": {
      const ids = [...new Set(r.warnings.filter((w) => w.code === "QUEUE_BACKLOG").flatMap((w) => w.nodeIds ?? []))].sort();
      if (ids.length === 0) return { pass: true, detail: "Every queue's consumers keep up." };
      const lines = ids.map((id) => {
        const n = r.nodes[id]!;
        return `${id}'s backlog grows by ${num(total(n.offered) - total(n.accepted))} msg/s.`;
      });
      return { pass: false, detail: lines.join(" ") };
    }
    case "noRefused": {
      const ids = r.warnings.filter((w) => w.code === "EXTERNAL_OVER_LIMIT").flatMap((w) => w.nodeIds ?? []);
      if (ids.length === 0) return { pass: true, detail: "Every call is within its limit." };
      const lines = ids.map((id) => {
        const n = r.nodes[id]!;
        return `${id} refuses ${num(total(n.offered) - total(n.accepted))} calls a second.`;
      });
      return { pass: false, detail: lines.join(" ") };
    }
    case "delivered": {
      const missing = check.to.filter((id) => !r.nodes[id]);
      if (missing.length) return { pass: false, detail: missing.map((id) => `${id} isn't in the design.`).join(" ") };
      const orders = model.nodes.filter((n) => n.type === "client").reduce((sum, n) => sum + r.nodes[n.id]!.offered.writes, 0);
      if (orders === 0) return { pass: false, detail: `No orders are made at ${num(check.users)} users.` };
      const short = check.to.filter((id) => total(r.nodes[id]!.offered) < orders * (1 - 1e-9));
      if (short.length) return { pass: false, detail: short.map((id) => `${id} gets ${share(total(r.nodes[id]!.offered) / orders)} of the orders.`).join(" ") };
      // Extra copies can make the amounts add up, but a queue still hands each message to only one of its consumers.
      for (const q of model.nodes.filter((n) => n.type === "queue")) {
        const fed = check.to.filter((id) => model.edges.some((e) => e.source === q.id && e.target === id && e.ratio > 0));
        if (fed.length > 1) return { pass: false, detail: `${q.id} gives each order to only one of ${and(fed)}.` };
      }
      return { pass: true, detail: "Every order reaches them." };
    }
  }
}

/** D28a: a step is done when every goal passes. */
export function gradeStep(model: Model, step: Step): { done: boolean; results: (Graded & { goal: string })[] } {
  const results = step.goals.map((g) => ({ goal: goalText(g), ...checkGoal(model, g) }));
  return { done: results.every((r) => r.pass), results };
}

/** D28a: every problem in a scenario's content; empty when it can ship. */
export function validateScenario(s: Scenario): string[] {
  const problems: string[] = [];
  for (const key of ["start", "solution"] as const) {
    const parsed = parseDocument(JSON.stringify(s[key]));
    if (!parsed.ok) problems.push(`${key}: the document doesn't open (${parsed.errors.map((e) => e.code).join(", ")}).`);
  }
  if (s.kind === "challenge" && s.steps.length !== 1) problems.push(`A challenge has exactly one step; this has ${s.steps.length}.`);
  s.steps.forEach((step, i) => {
    const at = `Step ${i + 1} (${step.title})`;
    if (step.goals.length === 0) problems.push(`${at} has no goals.`);
    if (step.hints.length === 0) problems.push(`${at} has no hints.`);
    for (const g of step.goals) {
      if ("users" in g && !(Number.isInteger(g.users) && g.users > 0)) problems.push(`${at}: users must be a whole number above 0.`);
      if (g.kind === "success" && !(Number.isInteger(g.atLeast) && g.atLeast >= 1 && g.atLeast <= 100)) problems.push(`${at}: atLeast must be a whole percent from 1 to 100.`);
      if (g.kind === "cost" && !(Number.isFinite(g.atMost) && g.atMost >= 0)) problems.push(`${at}: atMost must be a number of dollars, 0 or more.`);
      if (g.kind === "delivered" && g.to.length === 0) problems.push(`${at}: delivered must name at least one component.`);
      if (g.kind === "uses" && !(g.type in CATALOG)) problems.push(`${at}: "${g.type}" isn't a component type.`);
    }
  });
  return problems;
}
