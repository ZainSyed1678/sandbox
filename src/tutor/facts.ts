// D35a–b: what the tutor's model is told about the design, and the what_if tool. Pure functions over the engine.
// Everything is a short sentence built here, because the model misreads raw engine results (D34g).
import { z } from "zod";
import { CATALOG, configLine } from "../components/catalog";
import { afterFixes, capacityOf, changedText, fixGroups, latencyText, lost, num, outcomeShares, pct, share, shardsOf, total, usd } from "../components/describe";
import { analyze } from "../engine/analyze";
import { figuresOf } from "../engine/figures";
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
/** The engine's figures for two or more versions of a design, shown to the student as they are. The first column is the design now. */
export interface Comparison {
  title: string;
  columns: string[];
  rows: { name: string; values: string[] }[];
}
/** A design with its results. */
export interface Version {
  model: Model;
  result: AnalysisResult;
}
/** One figure across the versions. `shown`: it goes in the table; the success row always does. */
interface Row {
  name: string;
  /** Starts a sentence: "api1's load". */
  sentence: string;
  values: string[];
  /** For "rises" or "falls"; null when not a plain number. */
  nums: (number | null)[];
  about: string[];
  shown: boolean;
}

/** Shown for a part that a version doesn't have (D36j). */
const GONE = "—";
/** Keeps the request under D34d's 32 KB for any design. */
const MAX_PARTS = 40;
const MAX_LISTED = 15;

/** A sentence, and the components its figures are about (none ⇒ the whole design). */
export type Line = [text: string, about?: string[] | undefined];
export const tell = (lines: Line[], model: Model): Told => {
  const ids = model.nodes.map((n) => n.id);
  return { text: lines.map(([text]) => text).join("\n"), figures: lines.flatMap(([text, about = []]) => figuresIn(text, about, ids)) };
};
const some = <T>(items: T[]) => items.slice(0, MAX_LISTED);

const success = (r: AnalysisResult) => {
  const s = r.overall.successCombined;
  if (s !== null && r.overall.throttledCombined != null) {
    const o = outcomeShares(r.overall);
    return `${o.succeed} of requests succeed, ${o.throttled} are throttled (turned away by a rate limiter), ${o.fail} fail`;
  }
  return s === null ? "no requests are made" : `${share(s)} of requests succeed, ${lost(1 - s)} fail`;
};

/** With several clients, each one's own outcome: the overall share can't say whose requests fail. */
function clientLine(node: ModelNode, model: Model, r: AnalysisResult): Line {
  const line = `- ${node.id} (Client): ${configLine(node)}.`;
  const own = r.clients[node.id];
  if (Object.keys(r.clients).length < 2 || !own || own.successCombined === null) return [line];
  const o = outcomeShares(own);
  const to = model.edges.filter((e) => e.source === node.id).map((e) => e.target).join(" and ");
  return [`${line} Its requests go to ${to}: ${o.succeed} succeed, ${own.throttledCombined ? `${o.throttled} are throttled, ` : ""}${o.fail} fail. Their average latency: ${latencyText(own)}.`, [node.id]];
}

const part = (x: number | null) => (x === null ? "n/a" : share(x));

/** D35b, D36c: what differs between the design now and other versions of it. Loads only for parts whose load changed. */
function differences(base: Version, versions: Version[]): Row[] {
  const all = [base, ...versions];
  const rows: Row[] = [];
  const add = (name: string, sentence: string, values: string[], nums: (number | null)[], about: string[] = [], always = false) => {
    const changed = values.some((v) => v !== values[0]);
    rows.push({ name, sentence, values, nums, about, shown: always || changed });
  };
  const overall = all.map((v) => v.result.overall);
  add("Requests that succeed", "The share of requests that succeed", overall.map((o) => part(o.successCombined)), overall.map((o) => o.successCombined), [], true);
  for (const k of ["reads", "writes"] as const) {
    const values = overall.map((o) => part(o.success[k]));
    const repeats = values.every((v, i) => v === rows[0]!.values[i]);
    if (values.some((v) => v !== values[0]) && !repeats) add(`${k === "reads" ? "Reads" : "Writes"} that succeed`, `The share of ${k} that succeed`, values, overall.map((o) => o.success[k]));
  }
  if (overall.some((o) => o.throttledCombined != null)) {
    add("Requests throttled", "The share of requests a rate limiter turns away", overall.map((o) => outcomeShares(o).throttled), overall.map((o) => o.throttledCombined ?? 0));
  }
  add("Average latency", "Average latency", overall.map(latencyText), overall.map((o) => (o.unreliable ? null : o.latencyCombinedMs)));
  const costs = all.map((v) => v.result.cost.monthlyUsd);
  if (costs.some((c) => c !== costs[0])) add("Monthly cost", "The monthly cost", costs.map(usd), costs);

  // Every part busy in some version, busiest first; a part missing from a version shows "—".
  const peak = new Map<string, number>();
  for (const v of all) for (const n of busiest(v.model, v.result)) peak.set(n.id, Math.max(peak.get(n.id) ?? -1, v.result.nodes[n.id]!.offeredLoad ?? Infinity));
  const ids = [...peak.keys()].sort((a, b) => peak.get(b)! - peak.get(a)! || (a < b ? -1 : 1)).slice(0, MAX_PARTS);
  for (const id of ids) {
    const at = all.map((v) => ({ node: v.model.nodes.find((n) => n.id === id), res: v.result.nodes[id] }));
    const values = at.map(({ node, res }) => (node && res ? loadText(node, res) : GONE));
    if (values.some((v) => v !== values[0])) add(`${id} load`, `${id}'s load`, values, at.map(({ res }) => (res && res.status !== "down" ? res.offeredLoad : null)), [id]);
  }
  return rows;
}

/** D36c: the design now against other versions of it, for the table and for the model. */
export function compareVersions(base: Version, versions: (Version & { label: string; says: string })[], title: string): Told & { comparison: Comparison } {
  const rows = differences(base, versions);
  const lines: Line[] = versions.flatMap((v, i): Line[] => [
    [`${v.says}: ${success(v.result)}.`],
    ...rows.slice(1).filter((r) => r.shown).flatMap((r): Line[] => {
      const [now, then] = [r.values[0]!, r.values[i + 1]!];
      const sentence = `${r.sentence[0]!.toLowerCase()}${r.sentence.slice(1)}`;
      const id = r.about[0];
      // M34: a part only one side has. "cache1's load would be — instead of —" made the model look for cache1 on the pad.
      if (now === GONE && then === GONE) return [];
      if (now === GONE) return [[`${v.says}, ${sentence} would be ${then} (${id} is the part this version adds; it isn't on the pad).`, r.about]];
      if (then === GONE) return [[`${v.says} there would be no ${id} (${sentence} is ${now} now).`, r.about]];
      return [[`${v.says}, ${sentence} would be ${then} instead of ${now}.`, r.about]];
    }),
  ]);
  return {
    ...tell(lines, base.model),
    comparison: { title, columns: ["Now", ...versions.map((v) => v.label)], rows: rows.filter((r) => r.shown).map(({ name, values }) => ({ name, values })) },
  };
}

/** A SQL node whose primary is down can still serve reads from its replicas (D18a). */
function loadText(node: ModelNode, res: NodeResult): string {
  if (node.type === "sql" && !node.killed && res.status === "down" && res.pools?.replicas) return `primary down, replicas at ${pct(res.pools.replicas.offeredLoad)}`;
  if (res.status === "down") return "down";
  return pct(res.offeredLoad);
}
export const busiest = (model: Model, r: AnalysisResult) =>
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
export function nodeLine(node: ModelNode, res: NodeResult): Line {
  if (node.type === "limiter" && res.status !== "down") {
    const [gets, passes] = [total(res.offered), total(res.accepted)];
    const does = res.dropFraction > 0 ? `, lets ${num(passes)} through and turns away ${num(gets - passes)}, which is its job` : " and lets them all through";
    return [`- ${node.id} (${CATALOG.limiter.label}, ${configLine(node)}): it gets ${num(gets)} requests a second${does}.`, [node.id]];
  }
  if (node.type === "sql" && res.status !== "down") {
    const load = res.pools?.replicas ? `primary load ${pct(res.pools.primary.offeredLoad)}, read replicas load ${pct(res.pools.replicas.offeredLoad)}` : `load ${pct(res.offeredLoad)} of capacity`;
    return [`- ${node.id} (${CATALOG.sql.label}, ${configLine(node)}): ${load}${(res.offeredLoad ?? 0) > 1 ? ", OVERLOADED" : ""}. Gets ${num(total(res.offered))} requests a second. Each copy can handle ${num(figuresOf(node).capacity)}.${shardsOf(node) > 1 ? ` It has ${shardsOf(node)} shards, each with its own share of the data.` : ""}`, [node.id]];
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
    ...parts.filter((n) => n.type === "client").map((n) => clientLine(n, model, r)),
    ...parts.filter((n) => n.type !== "client").map((n) => nodeLine(n, r.nodes[n.id]!)),
    ...parts.flatMap((n): Line[] => {
      const changed = changedText(n);
      return changed ? [[`The student changed ${n.id}'s assumptions: ${changed}.`, [n.id]]] : [];
    }),
    [`Single points of failure: ${spofs(r)}.`],
    ...some(r.warnings).map((w): Line => [`Warning: ${w.message}`, w.nodeIds]),
    ...some(review(model, r)).map((f): Line => [`Review: ${f.title} (${f.nodeIds.join(", ")}).${goals ? "" : ` ${f.why}`}`, f.nodeIds]),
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
  shards: z.array(z.strictObject({ id: z.string(), count: z.number().int().min(1).max(100) })).optional(),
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
  const { users, down = [], primaryDown = [], instances = [], shards = [] } = parsed.data;
  if (users === undefined && down.length + primaryDown.length + instances.length + shards.length === 0) return fail("give at least one change to test.");
  if (goals && instances.length + shards.length) return fail("in an exercise the student makes changes on the pad. Suggest that they try it and look at the results.");

  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const unknown = [...down, ...primaryDown, ...[...instances, ...shards].map((i) => i.id)].filter((id) => !byId.has(id));
  if (unknown.length) return fail(`no component is called ${unknown.join(", ")}. The ids are ${model.nodes.slice(0, MAX_PARTS).map((n) => n.id).join(", ")}.`);
  for (const id of down) if (byId.get(id)!.type === "client") return fail(`${id} is a client; it can't be taken down.`);
  for (const id of primaryDown) if (byId.get(id)!.type !== "sql") return fail(`${id} isn't a SQL database, so it has no primary.`);
  for (const { id, count } of instances) {
    const params = byId.get(id)!.params;
    if (!("instances" in params)) return fail(`${id} has no instances to change. what_if can't change replicas or sizes, or add or remove a part: say the engine hasn't tested that, unless its figures were given above.`);
    if (params.instances === count) return fail(`${id} already has ${count}. Test a different number, or say you can't test this change.`);
  }
  for (const { id, count } of shards) {
    const node = byId.get(id)!;
    if (node.type !== "sql") return fail(`${id} isn't a SQL database, so it has no shards.`);
    if (shardsOf(node) === count) return fail(`${id} already has ${count}. Test a different number, or say you can't test this change.`);
  }
  if (users === model.settings.totalUsers) return fail(`the design already has ${num(users)} users. Test a different number.`);

  const count = new Map(instances.map((i) => [i.id, i.count]));
  const split = new Map(shards.map((i) => [i.id, i.count]));
  const changed: Model = {
    ...model,
    settings: { ...model.settings, totalUsers: users ?? model.settings.totalUsers },
    nodes: model.nodes.map((n) => ({
      ...n,
      ...(down.includes(n.id) ? { killed: true } : {}),
      ...(primaryDown.includes(n.id) ? { primaryKilled: true } : {}),
      ...(count.has(n.id) ? { params: { ...n.params, instances: count.get(n.id) } } : {}),
      ...(split.has(n.id) ? { params: { ...n.params, shards: split.get(n.id) } } : {}),
    }) as ModelNode),
  };
  const after = analyze(changed);
  if (after.status !== "ok") return fail((after.status === "invalid" ? after.errors : after.notices).map((e) => e.message).join("; "));

  const lines: Line[] = [];
  const changes: Line[] = [
    ...(users === undefined ? [] : [[`${num(users)} users instead of ${num(model.settings.totalUsers)}`] as Line]),
    ...down.map((id): Line => [`${id} down`, [id]]),
    ...primaryDown.map((id): Line => [`${id}'s primary down`, [id]]),
    ...instances.map(({ id, count: c }): Line => [`${id} with ${c} instance${c === 1 ? "" : "s"} instead of ${(byId.get(id)!.params as { instances: number }).instances}`, [id]]),
    ...shards.map(({ id, count: c }): Line => [`${id} with ${c} shard${c === 1 ? "" : "s"} instead of ${shardsOf(byId.get(id)!)}`, [id]]),
  ];

  const rows = differences({ model, result }, [{ model: changed, result: after }]);
  let moved = false;
  for (const r of rows) {
    const [before, then] = r.values as [string, string];
    const [from, to] = r.nums;
    const numeric = from != null && to != null && /\d/.test(before) && /\d/.test(then);
    // Code says which way a figure moved; the model gets it wrong (D34g).
    lines.push([before === then ? `${r.sentence} stays at ${then}.` : `${r.sentence} ${numeric ? (to > from ? "rises" : "falls") : "goes"} from ${before} to ${then}.`, r.about]);
    if (r === rows[0] && after.overall.successCombined !== null) lines.push([`After the change ${success(after)}.`]);
    const id = r.about[0];
    if (id) {
      moved = true;
      const node = changed.nodes.find((n) => n.id === id)!;
      if (node.type !== "limiter" && (after.nodes[id]!.offeredLoad ?? 0) > 1) lines.push([`${id} is OVERLOADED${handles(node, after.nodes[id]!)}.`, [id]]);
    }
  }
  lines.push([moved ? "The other components' loads don't change." : "No component's load changes."]);
  if (down.length + primaryDown.length === 0 && spofs(result) !== spofs(after)) lines.push([`Single points of failure after the change: ${spofs(after)}. Before it: ${spofs(result)}.`]);
  lines.push(...some(after.warnings).map((w): Line => [`Warning after the change: ${w.message}`, w.nodeIds]));
  if (!goals) lines.push(...fixes(changed, after).map(([text, about]): Line => [`After the change. ${text}`, about]));

  const told = tell([["TEST RESULT (a copy; the student's pad is unchanged)"], ...changes.map(([text, about]): Line => [`Change: ${text}.`, about]), ...lines], model);
  return { ok: true, ...told, comparison: { title: `${changes.map(([text]) => text).join(", ")}`, columns: ["Before", "After"], rows: rows.filter((r) => r.shown).map(({ name, values }) => ({ name, values })) } };
}
