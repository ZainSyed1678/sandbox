// D38(c): the design generator's six checks. Checks 2–5 are the D28 scenario goals, so their sentences match.
import { analyze } from "../engine/analyze";
import { byId } from "../engine/order";
import type { Model, ModelNode } from "../engine/types";
import { checkGoal, modelAt, type Check } from "../scenarios/scenarios";
import { lossesToOneFailure, mixedTargets } from "./survives";
import { unread } from "./wiring";

/** D38(a): what the student asked for. */
export interface Wanted {
  users: number;
  highAvailability: boolean;
  budget?: number;
}

export type CheckName = "loads" | "works" | "keepsUp" | "noSpof" | "budget" | "notOversized";

export interface CheckResult {
  name: CheckName;
  state: "pass" | "fail" | "skipped";
  detail: string;
}

const SIZES = ["S", "M", "L"] as const;

/** D38(c): all six, in order. A check that can't run yet is "skipped" with the reason. */
export function checkDraft(model: Model, wanted: Wanted): CheckResult[] {
  const loads = loadCheck(model, wanted.users);
  if (loads.state === "fail") {
    const rest: CheckName[] = ["works", "keepsUp", "noSpof", "budget", "notOversized"];
    return [loads, ...rest.map((name) => ({ name, state: "skipped" as const, detail: "Not checked: the design doesn't load." }))];
  }
  const goals = goalChecks(model, wanted);
  if (goals.some((c) => c.state === "fail")) {
    return [loads, ...goals, { name: "notOversized", state: "skipped", detail: "Not checked until the other checks pass." }];
  }
  return [loads, ...goals, oversized(model, wanted)];
}

/** D38(c) 1. Unlike D28b, every error or notice is listed, so a repair can fix them all at once. */
function loadCheck(model: Model, users: number): CheckResult {
  const r = analyze(modelAt(model, users));
  if (r.status === "invalid") return { name: "loads", state: "fail", detail: r.errors.map((e) => e.message).join(" ") };
  if (r.status === "incomplete") {
    return { name: "loads", state: "fail", detail: `The design isn't finished: ${r.notices.map((n) => n.message).join(" ")}` };
  }
  return { name: "loads", state: "pass", detail: "The design opens and is finished." };
}

/** D38(c) 2–5, each a D28 goal, or skipped when it wasn't asked for. */
function goalChecks(model: Model, wanted: Wanted): CheckResult[] {
  const goal = (name: CheckName, check: Check): CheckResult => {
    const g = checkGoal(model, check);
    return { name, state: g.pass ? "pass" : "fail", detail: g.detail };
  };
  return [
    readsData(model, goal("works", { kind: "success", users: wanted.users, atLeast: 99 })),
    goal("keepsUp", { kind: "noBacklog", users: wanted.users }),
    wanted.highAvailability
      ? availability(modelAt(model, wanted.users), goal("noSpof", { kind: "noSpof", users: wanted.users }))
      : { name: "noSpof", state: "skipped", detail: "High availability wasn't asked for." },
    wanted.budget === undefined
      ? { name: "budget", state: "skipped", detail: "No budget was given." }
      : goal("budget", { kind: "cost", atMost: wanted.budget }),
  ];
}

/** D38(v): the D28 goal, plus at least one data store that the users' reads reach. */
function readsData(model: Model, works: CheckResult): CheckResult {
  const dry = unread(model);
  return dry ? { ...works, state: "fail", detail: works.state === "fail" ? `${works.detail} ${dry}` : dry } : works;
}

/** D38(s): the D28 goal, plus load balancers with unlike targets and failures that lose only part of the traffic. */
function availability(model: Model, spof: CheckResult): CheckResult {
  const r = analyze(model);
  const named = r.status === "ok" ? r.spofs.map((s) => s.nodeId) : [];
  const more = [...mixedTargets(model), ...lossesToOneFailure(model, named)];
  return more.length ? { ...spof, state: "fail", detail: [...(spof.state === "fail" ? [spof.detail] : []), ...more].join(" ") } : spof;
}

/** D38(c) 6: every one-step-smaller variant that still passes 1–5 is named, by ascending node id. */
function oversized(model: Model, wanted: Wanted): CheckResult {
  const found = variants(model)
    .filter(({ model: v }) => passesFirst(v, wanted, 5))
    .map(({ node, says }) => `${node.id} would still pass ${says}.`);
  return found.length
    ? { name: "notOversized", state: "fail", detail: found.join(" ") }
    : { name: "notOversized", state: "pass", detail: "Nothing could be smaller and still pass." };
}

/** True when checks 1 to `upTo` (4: without the budget; 5: with it) pass or are skipped. */
export function passesFirst(model: Model, wanted: Wanted, upTo: 4 | 5): boolean {
  if (loadCheck(model, wanted.users).state !== "pass") return false;
  return goalChecks(model, wanted)
    .filter((c) => upTo === 5 || c.name !== "budget")
    .every((c) => c.state !== "fail");
}

export interface Variant {
  node: ModelNode;
  model: Model;
  /** "with 1 instance", for check 6. */
  says: string;
  /** "api1: 2 instances → 1", for shrinking (D38l). */
  step: string;
}

/** D38(c) 6, D38(l): every one-step-smaller design, by ascending node id, then instances, replicas, shards, size. */
export function variants(model: Model): Variant[] {
  return [...model.nodes]
    .sort((a, b) => byId(a.id, b.id))
    .flatMap((node) => smaller(node).map((v) => ({ ...v, node, model: { ...model, nodes: model.nodes.map((n) => (n.id === node.id ? v.change : n)) } })));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One instance fewer, one replica fewer, one shard fewer, one size smaller: whichever the part has room for. */
function smaller(node: ModelNode): { change: ModelNode; says: string; step: string }[] {
  if (!("size" in node.params)) return []; // client, DNS, external service, limiter
  const params = node.params;
  const out: { change: ModelNode; says: string; step: string }[] = [];
  if ("instances" in params && params.instances >= 2) {
    const n = params.instances - 1;
    out.push({ change: { ...node, params: { ...params, instances: n } } as ModelNode, says: `with ${plural(n, "instance")}`, step: `${node.id}: ${plural(params.instances, "instance")} → ${n}` });
  }
  if ("readReplicas" in params && params.readReplicas >= 1) {
    const r = params.readReplicas - 1;
    out.push({
      change: { ...node, params: { ...params, readReplicas: r } } as ModelNode,
      says: r === 0 ? "with no replicas" : `with ${plural(r, "replica")}`,
      step: `${node.id}: ${plural(params.readReplicas, "replica")} → ${r}`,
    });
  }
  if ("shards" in params && params.shards !== undefined && params.shards >= 2) {
    const n = params.shards - 1;
    out.push({ change: { ...node, params: { ...params, shards: n } } as ModelNode, says: `with ${plural(n, "shard")}`, step: `${node.id}: ${plural(params.shards, "shard")} → ${n}` });
  }
  const i = SIZES.indexOf(params.size);
  if (i > 0) out.push({ change: { ...node, params: { ...params, size: SIZES[i - 1]! } } as ModelNode, says: `at size ${SIZES[i - 1]}`, step: `${node.id}: ${params.size} → ${SIZES[i - 1]}` });
  return out;
}
