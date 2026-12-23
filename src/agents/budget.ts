// D38(o, t): over budget, code takes out the parts the checks don't need, then tells the model what each part costs
// and which other changes would fit. Those stay the model's choice (D38l).
import { usd } from "../components/describe";
import { analyze } from "../engine/analyze";
import { byId } from "../engine/order";
import type { Carries, Edge, Model, ModelNode } from "../engine/types";
import { defaults } from "../store/design";
import { passesFirst, type Wanted } from "./checks";
import { grow } from "./grow";
import { shrink } from "./shrink";
import { and } from "./wiring";

/** Parts that only pass requests on, and so can be taken out. A queue isn't one: users would wait for the worker (D15). */
const PASS_THROUGH = ["lb", "dns", "gateway", "limiter", "cache", "cdn"];
/** One target gets everything from an lb or dns (D1, D17b), whatever the edge's weight. */
const SPLITS = ["lb", "dns"];

const monthly = (model: Model) => {
  const r = analyze(model);
  return r.status === "invalid" ? 0 : r.cost.monthlyUsd;
};

/** Every part's monthly cost (D20), by id; the client is free and left out. */
export function partCosts(model: Model): { id: string; usd: number }[] {
  const r = analyze(model);
  if (r.status === "invalid") return [];
  return model.nodes
    .filter((n) => n.type !== "client")
    .map((n) => ({ id: n.id, usd: r.nodes[n.id]!.monthlyCostUsd }))
    .sort((a, b) => byId(a.id, b.id));
}

const both = (a: Carries, b: Carries): Carries | null => (a === "both" ? b : b === "both" || a === b ? a : null);

/** The design without `id`: each connection into it joined to its one connection out. */
function without(model: Model, id: string, out: Edge, splits: boolean): Model {
  const joined = model.edges.flatMap((e) => {
    if (e.target !== id) return [];
    const carries = both(e.carries, out.carries);
    return carries ? [{ id: `${e.id}+${out.id}`, source: e.source, target: out.target, ratio: e.ratio * (splits ? 1 : out.ratio), carries }] : [];
  });
  const edges = model.edges.filter((e) => e.source !== id && e.target !== id);
  for (const j of joined) {
    // Reads that now go the same way as the writes share their connection.
    const i = edges.findIndex((e) => e.source === j.source && e.target === j.target && e.ratio === j.ratio && both(e.carries, j.carries) === null);
    if (i >= 0) edges[i] = { ...edges[i]!, carries: "both" };
    else edges.push(j);
  }
  return { ...model, nodes: model.nodes.filter((n) => n.id !== id), edges };
}

/** Taken out as in D38(o), or null if the part isn't one that only passes requests on. */
function takenOut(model: Model, n: ModelNode): Model | null {
  const outs = model.edges.filter((e) => e.source === n.id);
  return PASS_THROUGH.includes(n.type) && outs.length === 1 ? without(model, n.id, outs[0]!, SPLITS.includes(n.type)) : null;
}

/** D38(o): parts that can each be taken out with checks 1–4 still passing, nothing grown; and what that saves after shrinking. */
export function removable(model: Model, wanted: Wanted): { id: string; saves: number }[] {
  const cost = monthly(model);
  return [...model.nodes]
    .sort((a, b) => byId(a.id, b.id))
    .flatMap((n) => {
      const smaller = takenOut(model, n);
      if (!smaller || !passesFirst(smaller, wanted, 4)) return [];
      return [{ id: n.id, saves: cost - monthly(shrink(smaller, wanted).model) }];
    });
}

/** D38(t): over budget, take out the part that saves the most (ties: ascending id), shrink, and look again until it fits. */
export function trim(model: Model, wanted: Wanted): { model: Model; steps: string[] } {
  const steps: string[] = [];
  for (let now = model; ; ) {
    if (passesFirst(now, wanted, 5) || !passesFirst(now, wanted, 4)) return { model: now, steps };
    const parts = removable(now, wanted).filter((p) => p.saves > 0);
    if (!parts.length) return { model: now, steps };
    const { id } = parts.reduce((a, b) => (b.saves > a.saves ? b : a));
    const next = shrink(takenOut(now, now.nodes.find((n) => n.id === id)!)!, wanted);
    steps.push(`${id}: taken out`, ...next.steps);
    now = next.model;
  }
}

const STORES = ["sql", "nosql", "search", "objectStorage"];

/** `front` takes over the reads of the connections in `reads`, and sends its misses to `target`. */
function inFront(model: Model, type: "cache" | "cdn", reads: Edge[], target: string, wanted: Wanted): Model {
  let id = `${type}1`;
  for (let i = 2; model.nodes.some((n) => n.id === id); i++) id = `${type}${i}`;
  const fresh = defaults(type, id);
  const front = { ...fresh, params: { ...fresh.params, size: "S", instances: wanted.highAvailability ? 2 : 1 } } as ModelNode;
  const edges = model.edges.flatMap((e): Edge[] =>
    !reads.includes(e) ? [e] : [{ ...e, target: id, carries: "reads" }, ...(e.carries === "both" ? [{ ...e, id: `${e.id}-writes`, carries: "writes" as const }] : [])],
  );
  return { ...model, nodes: [...model.nodes, front], edges: [...edges, { id: `${id}-misses`, source: id, target, ratio: 1, carries: "reads" }] };
}

/** `id`, and every part that only it fed or that only fed it. */
function branch(model: Model, id: string): string[] {
  const gone = new Set([id]);
  for (let before = 0; before < gone.size; ) {
    before = gone.size;
    for (const n of model.nodes) {
      if (["client", "api", "gateway", "lb"].includes(n.type)) continue;
      const callers = model.edges.filter((e) => e.target === n.id);
      const calls = model.edges.filter((e) => e.source === n.id);
      if ((callers.length && callers.every((e) => gone.has(e.source))) || (calls.length && calls.every((e) => gone.has(e.target)))) gone.add(n.id);
    }
  }
  return [...gone].sort(byId);
}

/**
 * D38(t): other parts that would fit the budget with every check passing, tried one at a time by the engine.
 * Leaving out only a cache or CDN is never listed: the reads would go nowhere and the design would still "pass".
 */
export function fitting(model: Model, wanted: Wanted): string[] {
  const nodes = [...model.nodes].sort((a, b) => byId(a.id, b.id));
  const readers = (id: string) => model.edges.filter((e) => e.target === id && e.carries !== "writes");
  const has = (type: string) => nodes.some((n) => n.type === type);
  const adds: { says: string; model: Model }[] = [
    ...nodes.filter((n) => !has("cache") && (n.type === "sql" || n.type === "nosql") && readers(n.id).length > 0).map((n) => ({ says: `a cache in front of ${n.id}`, model: inFront(model, "cache", readers(n.id), n.id, wanted) })),
    ...model.edges.filter((e) => !has("cdn") && e.source === "client1" && e.carries !== "writes").map((e) => ({ says: `a cdn in front of ${e.target}`, model: inFront(model, "cdn", [e], e.target, wanted) })),
  ];
  const drops = nodes.flatMap((n) => {
    if (![...STORES, "queue", "topic"].includes(n.type)) return [];
    const gone = branch(model, n.id);
    const left = { ...model, nodes: model.nodes.filter((x) => !gone.includes(x.id)), edges: model.edges.filter((e) => !gone.includes(e.source) && !gone.includes(e.target)) };
    return left.nodes.some((x) => STORES.includes(x.type)) ? [{ says: `without ${and(gone)}`, model: left }] : [];
  });
  const fits = (changes: { says: string; model: Model }[]) => {
    const said = changes.flatMap((c) => {
      const sized = trim(shrink(grow(c.model, wanted).model, wanted).model, wanted).model;
      return passesFirst(sized, wanted, 5) ? [`${c.says}, ${usd(monthly(sized))} a month`] : [];
    });
    return [...new Set(said)].join("; ");
  };
  const [added, dropped] = [fits(adds), fits(drops)];
  return [
    ...(added ? [`This would fit the budget: ${added}.`] : []),
    ...(dropped ? [`This would fit too, but only if the description doesn't need what it leaves out: ${dropped}.`] : []),
  ];
}

/** The lines added to the feedback when the budget check fails. */
export function budgetLines(model: Model, wanted: Wanted): string[] {
  const costs = `Each part a month: ${partCosts(model).map((p) => `${p.id} ${usd(p.usd)}`).join(", ")}.`;
  return passesFirst(model, wanted, 4) ? [costs, ...fitting(model, wanted)] : [costs];
}
