// D35a–b: what the tutor's model is told about the design, and the what_if tool. Pure functions over the engine.
// Everything is a short sentence built here, because the model misreads raw engine results (D34g).
import { z } from "zod";
import { CATALOG, configLine } from "../components/catalog";
import { afterFixes, capacityOf, fixGroups, latencyText, lost, num, pct, share, total, usd } from "../components/describe";
import { analyze } from "../engine/analyze";
import { REGISTRY } from "../engine/registry";
import type { AnalysisResult, Model, ModelNode, NodeResult, Result } from "../engine/types";
import { review } from "../review/review";
import { figuresIn, type Figure } from "./check";

export interface Situation {
  model: Model;
  result: Result;
  /** In a scenario: the step's goals. The tutor then only hints, and suggested fixes are left out (D35e). */
  goals?: string[];
}
export interface Told {
  text: string;
  figures: Figure[];
}
/** The engine's before and after, shown to the student as they are. */
export interface Comparison {
  title: string;
  rows: { name: string; before: string; after: string }[];
}

/** Keeps the request under D34d's 32 KB for any design. */
const MAX_PARTS = 40;
const MAX_LISTED = 15;

/** A sentence, and the components its figures are about (none ⇒ the whole design). */
type Line = [text: string, about?: string[] | undefined];
const tell = (lines: Line[], model: Model): Told => {
  const ids = model.nodes.map((n) => n.id);
  return { text: lines.map(([text]) => text).join("\n"), figures: lines.flatMap(([text, about = []]) => figuresIn(text, about, ids)) };
};
const some = <T>(items: T[]) => items.slice(0, MAX_LISTED);

const success = (r: AnalysisResult) => {
  const s = r.overall.successCombined;
  return s === null ? "no requests are made" : `${share(s)} of requests succeed, ${lost(1 - s)} fail`;
};

/** A SQL node whose primary is down can still serve reads from its replicas (D18a). */
function loadText(node: ModelNode, res: NodeResult): string {
  if (node.type === "sql" && !node.killed && res.status === "down" && res.pools?.replicas) return `primary down, replicas at ${pct(res.pools.replicas.offeredLoad)}`;
  if (res.status === "down") return "down";
  return pct(res.offeredLoad);
}
const busiest = (model: Model, r: AnalysisResult) =>
  model.nodes
    .filter((n) => n.type !== "client" && n.type !== "dns" && r.nodes[n.id])
    .sort((a, b) => (r.nodes[b.id]!.offeredLoad ?? Infinity) - (r.nodes[a.id]!.offeredLoad ?? Infinity) || (a.id < b.id ? -1 : 1))
    .slice(0, MAX_PARTS);

const spofs = (r: AnalysisResult) => some(r.spofs).map((s) => (s.part === "primary" ? `the primary of ${s.nodeId}` : s.nodeId)).join(", ") || "none";
const fixes = (model: Model, r: AnalysisResult): Line[] =>
  some(fixGroups(model, r)).map((f) => [`Suggested: ${f.label}${f.deltaUsd === null ? "" : ` (${f.deltaUsd < 0 ? "saves" : "adds"} ${usd(Math.abs(f.deltaUsd))} a month)`}.`, f.ids]);

const handles = (node: ModelNode, res: NodeResult) => {
  const cap = node.type === "sql" ? null : capacityOf(node); // a SQL node has a capacity per pool, not one
  return cap === null ? "" : `: it gets ${num(total(res.offered))} requests a second and can handle ${num(cap)}`;
};
function nodeLine(node: ModelNode, res: NodeResult): Line {
  if (node.type === "sql" && res.status !== "down") {
    const load = res.pools?.replicas ? `primary load ${pct(res.pools.primary.offeredLoad)}, read replicas load ${pct(res.pools.replicas.offeredLoad)}` : `load ${pct(res.offeredLoad)} of capacity`;
    return [`- ${node.id} (${CATALOG.sql.label}, ${configLine(node)}): ${load}${(res.offeredLoad ?? 0) > 1 ? ", OVERLOADED" : ""}. Gets ${num(total(res.offered))} requests a second. Each copy can handle ${num(REGISTRY.sql.capacityPerInstance[node.params.size])}.`, [node.id]];
  }
  const cap = node.type === "sql" ? null : capacityOf(node);
  const load = loadText(node, res);
  const state = load === "down" || load.startsWith("primary") ? `${load}.` : `load ${load} of capacity${(res.offeredLoad ?? 0) > 1 ? ", OVERLOADED" : ""}.`;
  return [`- ${node.id} (${CATALOG[node.type].label}, ${configLine(node)}): ${state} Gets ${num(total(res.offered))} requests a second${cap === null ? "" : ` and can handle ${num(cap)}`}.`, [node.id]];
}

/** D35a: the design as it is on the pad right now. */
export function contextFor({ model, result, goals }: Situation): Told {
  const parts = result.status === "invalid" ? model.nodes.slice(0, MAX_PARTS) : [...model.nodes.filter((n) => n.type === "client" || n.type === "dns").slice(0, MAX_LISTED), ...busiest(model, result)];
  const listed = new Set(parts.map((n) => n.id));
  const arrows = model.edges.filter((e) => listed.has(e.source) && listed.has(e.target)).slice(0, 2 * MAX_PARTS);
  const lines: Line[] = [
    ["THE DESIGN ON THE STUDENT'S PAD"],
    ...(listed.size < model.nodes.length ? [[`Only the ${MAX_PARTS} busiest of ${model.nodes.length} components are listed.`] as Line] : []),
    [`Connections: ${arrows.map((e) => `${e.source} to ${e.target}${e.carries === "both" ? "" : ` (${e.carries} only)`}`).join(", ") || "none"}.`],
  ];
  if (goals) lines.push(["The student is solving an exercise. Hints only: never name the change that meets a goal, even if asked. Goals of this step:"], ...goals.map((g): Line => [`- ${g}`]));

  if (result.status !== "ok") {
    const problems = result.status === "invalid" ? result.errors : result.notices;
    lines.push(
      [`Components: ${parts.map((n) => `${n.id} (${CATALOG[n.type].label})`).join(", ") || "none"}.`],
      [result.status === "invalid" ? "The design has errors, so the engine has no results:" : "The design isn't finished, so there are no results yet:"],
      ...some(problems).map((p): Line => [`- ${p.message}`, p.nodeIds]),
    );
    return tell(lines, model);
  }

  const r = result;
  const { reads, writes } = r.overall.success;
  lines.push(
    ["ENGINE RESULTS NOW"],
    [`${num(model.settings.totalUsers)} users; ${success(r)}.${reads === null || writes === null ? "" : ` Reads: ${share(reads)} succeed. Writes: ${share(writes)} succeed.`}`],
    [`Average latency: ${latencyText(r.overall)}. Cost: ${usd(r.cost.monthlyUsd)} a month (example prices, not a real cloud's).`],
    ...parts.filter((n) => n.type === "client").map((n): Line => [`- ${n.id} (Client): ${configLine(n)}.`]),
    ...parts.filter((n) => n.type !== "client").map((n) => nodeLine(n, r.nodes[n.id]!)),
    [`Single points of failure: ${spofs(r)}.`],
    ...some(r.warnings).map((w): Line => [`Warning: ${w.message}`, w.nodeIds]),
    ...some(review(model)).map((f): Line => [`Review: ${f.title} (${f.nodeIds.join(", ")}).${goals ? "" : ` ${f.why}`}`, f.nodeIds]),
  );
  const fixed = goals ? null : afterFixes(model, r);
  if (!goals) lines.push(...fixes(model, r));
  if (fixed)
    lines.push(
      [`With every suggested change: ${success(fixed)}; cost ${usd(fixed.cost.monthlyUsd)} a month.`],
      ...some(parts.filter((n) => n.type !== "client" && n.type !== "dns")).map((n): Line => [`With every suggested change: ${n.id}'s load is ${loadText(n, fixed.nodes[n.id]!)}.`, [n.id]]),
    );
  return tell(lines, model);
}

const Args = z.strictObject({
  users: z.number().int().min(0).optional(),
  down: z.array(z.string()).optional(),
  primaryDown: z.array(z.string()).optional(),
  instances: z.array(z.strictObject({ id: z.string(), count: z.number().int().min(1) })).optional(),
});

type Tested = ({ ok: true; comparison: Comparison } & Told) | { ok: false; error: string };
const fail = (error: string): Tested => ({ ok: false, error: `ERROR: ${error}` });

/** D35b: runs the engine on a changed copy. Errors are worded for the model, which can correct its call. */
export function whatIf({ model, result, goals }: Situation, args: string): Tested {
  if (result.status !== "ok") return fail("the design has to be finished and free of errors first.");
  let json: unknown;
  try {
    json = JSON.parse(args || "{}");
  } catch {
    return fail("the arguments aren't valid JSON.");
  }
  const parsed = Args.safeParse(json);
  if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const { users, down = [], primaryDown = [], instances = [] } = parsed.data;
  if (users === undefined && down.length + primaryDown.length + instances.length === 0) return fail("give at least one change to test.");
  if (goals && instances.length) return fail("in an exercise the student makes changes on the pad. Suggest that they try it and look at the results.");

  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const unknown = [...down, ...primaryDown, ...instances.map((i) => i.id)].filter((id) => !byId.has(id));
  if (unknown.length) return fail(`no component is called ${unknown.join(", ")}. The ids are ${model.nodes.slice(0, MAX_PARTS).map((n) => n.id).join(", ")}.`);
  for (const id of down) if (byId.get(id)!.type === "client") return fail(`${id} is a client; it can't be taken down.`);
  for (const id of primaryDown) if (byId.get(id)!.type !== "sql") return fail(`${id} isn't a SQL database, so it has no primary.`);
  for (const { id } of instances) if (!("instances" in byId.get(id)!.params)) return fail(`${id} has no instances to change.`);

  const count = new Map(instances.map((i) => [i.id, i.count]));
  const changed: Model = {
    ...model,
    settings: { ...model.settings, totalUsers: users ?? model.settings.totalUsers },
    nodes: model.nodes.map((n) => ({
      ...n,
      ...(down.includes(n.id) ? { killed: true } : {}),
      ...(primaryDown.includes(n.id) ? { primaryKilled: true } : {}),
      ...(count.has(n.id) ? { params: { ...n.params, instances: count.get(n.id) } } : {}),
    }) as ModelNode),
  };
  const after = analyze(changed);
  if (after.status !== "ok") return fail((after.status === "invalid" ? after.errors : after.notices).map((e) => e.message).join("; "));

  const rows: Comparison["rows"] = [];
  const lines: Line[] = [];
  /** Code says which way a figure moved; the model gets it wrong (D34g). `sentence` starts the line: "api1's load". */
  const compare = (name: string, sentence: string, before: string, then: string, from: number | null, to: number | null, about: string[] = []) => {
    if (before !== then || rows.length === 0) rows.push({ name, before, after: then }); // success always shows
    const numeric = from !== null && to !== null && /\d/.test(before) && /\d/.test(then);
    lines.push([before === then ? `${sentence} stays at ${then}.` : `${sentence} ${numeric ? (to > from ? "rises" : "falls") : "goes"} from ${before} to ${then}.`, about]);
  };
  const changes: Line[] = [
    ...(users === undefined ? [] : [[`${num(users)} users instead of ${num(model.settings.totalUsers)}`] as Line]),
    ...down.map((id): Line => [`${id} down`, [id]]),
    ...primaryDown.map((id): Line => [`${id}'s primary down`, [id]]),
    ...instances.map(({ id, count: c }): Line => [`${id} with ${c} instance${c === 1 ? "" : "s"} instead of ${(byId.get(id)!.params as { instances: number }).instances}`, [id]]),
  ];

  const was = result.overall;
  const now = after.overall;
  const part = (x: number | null) => (x === null ? "n/a" : share(x));
  compare("Requests that succeed", "The share of requests that succeed", part(was.successCombined), part(now.successCombined), was.successCombined, now.successCombined);
  if (now.successCombined !== null) lines.push([`After the change ${success(after)}.`]);
  for (const k of ["reads", "writes"] as const) {
    const title = k === "reads" ? "Reads" : "Writes";
    const [a, b] = [part(was.success[k]), part(now.success[k])];
    const repeats = a === part(was.successCombined) && b === part(now.successCombined);
    if (a !== b && !repeats) compare(`${title} that succeed`, `The share of ${k} that succeed`, part(was.success[k]), part(now.success[k]), was.success[k], now.success[k]);
  }
  const speed = (o: typeof now) => (o.unreliable ? null : o.latencyCombinedMs);
  compare("Average latency", "Average latency", latencyText(was), latencyText(now), speed(was), speed(now));
  if (result.cost.monthlyUsd !== after.cost.monthlyUsd) compare("Monthly cost", "The monthly cost", usd(result.cost.monthlyUsd), usd(after.cost.monthlyUsd), result.cost.monthlyUsd, after.cost.monthlyUsd);

  const moved = busiest(changed, after).filter((n) => loadText(byId.get(n.id)!, result.nodes[n.id]!) !== loadText(n, after.nodes[n.id]!));
  for (const n of moved) {
    const [a, b] = [result.nodes[n.id]!, after.nodes[n.id]!];
    const plain = a.status !== "down" && b.status !== "down";
    compare(`${n.id} load`, `${n.id}'s load`, loadText(byId.get(n.id)!, a), loadText(n, b), plain ? a.offeredLoad : null, plain ? b.offeredLoad : null, [n.id]);
    if ((b.offeredLoad ?? 0) > 1) lines.push([`${n.id} is OVERLOADED${handles(n, b)}.`, [n.id]]);
  }
  lines.push([moved.length ? "The other components' loads don't change." : "No component's load changes."]);
  if (down.length + primaryDown.length === 0 && spofs(result) !== spofs(after)) lines.push([`Single points of failure after the change: ${spofs(after)}. Before it: ${spofs(result)}.`]);
  lines.push(...some(after.warnings).map((w): Line => [`Warning after the change: ${w.message}`, w.nodeIds]));
  if (!goals) lines.push(...fixes(changed, after).map(([text, about]): Line => [`After the change. ${text}`, about]));

  const told = tell([["TEST RESULT (a copy; the student's pad is unchanged)"], ...changes.map(([text, about]): Line => [`Change: ${text}.`, about]), ...lines], model);
  return { ok: true, ...told, comparison: { title: `${changes.map(([text]) => text).join(", ")}`, rows } };
}
