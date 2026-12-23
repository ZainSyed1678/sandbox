// D38(o): over budget, tell the model what each part costs and which parts the checks don't need.
// Code never takes a part out itself: which parts a design has stays the model's choice (D38l).
import { usd } from "../components/describe";
import { analyze } from "../engine/analyze";
import { byId } from "../engine/order";
import type { Carries, Edge, Model } from "../engine/types";
import { passesFirst, type Wanted } from "./checks";
import { shrink } from "./shrink";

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
  return {
    ...model,
    nodes: model.nodes.filter((n) => n.id !== id),
    edges: [...model.edges.filter((e) => e.source !== id && e.target !== id), ...joined],
  };
}

/** D38(o): parts that can each be taken out with checks 1–4 still passing, nothing grown; and what that saves after shrinking. */
export function removable(model: Model, wanted: Wanted): { id: string; saves: number }[] {
  const cost = monthly(model);
  return [...model.nodes]
    .sort((a, b) => byId(a.id, b.id))
    .flatMap((n) => {
      const outs = model.edges.filter((e) => e.source === n.id);
      if (!PASS_THROUGH.includes(n.type) || outs.length !== 1) return [];
      const smaller = without(model, n.id, outs[0]!, SPLITS.includes(n.type));
      if (!passesFirst(smaller, wanted, 4)) return [];
      return [{ id: n.id, saves: cost - monthly(shrink(smaller, wanted).model) }];
    });
}

/** The two lines added to the feedback when the budget check fails. */
export function budgetLines(model: Model, wanted: Wanted): string[] {
  const parts = removable(model, wanted);
  return [
    `Each part a month: ${partCosts(model).map((p) => `${p.id} ${usd(p.usd)}`).join(", ")}.`,
    `Not needed by the checks (each on its own): ${parts.length ? parts.map((p) => `${p.id} (saves ${usd(p.saves)})`).join(", ") : "none"}.`,
  ];
}
