// D38(v): two wrong connections whose repair the feedback used to spell out, made by code instead.
import { byId } from "../engine/order";
import type { Carries, Edge, Model } from "../engine/types";
import type { Wanted } from "./checks";
import { CALLED } from "./survives";
import { isStore, kinds, reaches, type Kind } from "./wiring";

type Rewired = { model: Model; steps: string[] };

const say = (k: Kind[]): Carries => (k.length === 2 ? "both" : k[0]!);
const leadsTo = (model: Model, from: string, to: string) => reaches(model, from, to, "reads") || reaches(model, from, to, "writes");
const unique = (ids: string[]) => [...new Set(ids)].sort(byId);

export function rewire(model: Model, wanted: Wanted): Rewired {
  const steps: string[] = [];
  const stores = outOfStores(model, steps);
  return { model: wanted.highAvailability ? unlikeTargets(stores, steps) : stores, steps };
}

function connected(model: Model, source: string, target: string, carries: Carries, ratio: number, steps: string[]): Model {
  steps.push(`${source}: connected to ${target}`);
  return { ...model, edges: [...model.edges, { id: `${source}-${target}-moved`, source, target, ratio, carries }] };
}

/** Data stores call nothing: the connection goes, and a part only the store reached is called by the store's callers. */
function outOfStores(model: Model, steps: string[]): Model {
  const typeOf = new Map(model.nodes.map((n) => [n.id, n.type]));
  const wrong = model.edges.filter((e) => isStore(typeOf.get(e.source)!));
  if (!wrong.length) return model;
  let now: Model = { ...model, edges: model.edges.filter((e) => !wrong.includes(e)) };
  for (const e of wrong) {
    steps.push(`${e.source}: connection to ${e.target === e.source ? "itself" : e.target} removed`);
    if (e.target === e.source || typeOf.get(e.target) === "client" || now.edges.some((x) => x.target === e.target)) continue;
    const callers = now.edges.filter((x) => x.target === e.source && ["api", "worker"].includes(typeOf.get(x.source)!)).map((x) => x.source);
    for (const c of unique(callers)) if (!leadsTo(now, e.target, c)) now = connected(now, c, e.target, e.carries, e.ratio, steps);
  }
  return now;
}

/** D38(s) 1: what an lb feeds beside API servers, those servers call instead, for the reads or writes they don't already send there. */
function unlikeTargets(model: Model, steps: string[]): Model {
  const typeOf = new Map(model.nodes.map((n) => [n.id, n.type]));
  let now = model;
  for (const lb of unique(model.nodes.filter((n) => n.type === "lb").map((n) => n.id))) {
    const outs = now.edges.filter((e) => e.source === lb);
    const others = outs.filter((e) => typeOf.get(e.target) !== "api");
    const apis = unique(outs.filter((e) => !others.includes(e)).map((e) => e.target));
    if (!others.length || !apis.length || !others.every((o) => CALLED.includes(typeOf.get(o.target)!))) continue;
    if (others.some((o) => apis.some((a) => leadsTo(now, o.target, a)))) continue; // the API calling it would be a loop
    const all = say((["reads", "writes"] as const).filter((k) => outs.some((e) => kinds(e.carries).includes(k))));
    now = { ...now, edges: now.edges.filter((e) => !others.includes(e)).map((e): Edge => (e.source === lb ? { ...e, carries: all } : e)) };
    for (const o of others) {
      steps.push(`${lb}: connection to ${o.target} removed`);
      for (const a of apis) {
        const missing = kinds(o.carries).filter((k) => !(k === "writes" && typeOf.get(o.target) === "cache") && !reaches(now, a, o.target, k));
        if (missing.length) now = connected(now, a, o.target, say(missing), 1, steps);
      }
    }
  }
  return now;
}
