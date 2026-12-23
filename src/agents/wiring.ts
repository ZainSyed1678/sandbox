// D38(u), D40(o): code connects a cache with nothing behind it; for the rest, what a draft that doesn't load should connect
// differently. The engine's own sentences are for the editor, which highlights the parts; the model needs their names.
// D38(v): who reaches what, for rewire.ts and check 2.
import { analyze } from "../engine/analyze";
import { byId } from "../engine/order";
import { BEHAVIOUR } from "../engine/registry";
import type { Carries, Edge, Issue, Model, ModelNode } from "../engine/types";

export const and = (ids: string[]) => (ids.length <= 1 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

export function wiringLines(model: Model): string[] {
  const r = analyze(model);
  const issues: Issue[] = r.status === "invalid" ? r.errors : r.notices;
  return issues.flatMap((i) => {
    if (i.code === "CACHE_NO_ORIGIN") return i.nodeIds.map((id) => `${id} needs a connection that carries reads to the part whose answers it keeps.`); // connect() found none
    if (i.code === "UNREACHABLE_NODE") return [`Nothing reaches ${and(i.nodeIds)}: connect a part that gets traffic to ${i.nodeIds.length === 1 ? "it" : "them"}, or leave ${i.nodeIds.length === 1 ? "it" : "them"} out.`];
    return [];
  });
}

export type Kind = "reads" | "writes";
export const kinds = (c: Carries): Kind[] => (c === "both" ? ["reads", "writes"] : [c]);
export const isStore = (type: ModelNode["type"]) => ["sqlStore", "store"].includes(BEHAVIOUR[type]);

/** D38(v): whether `from` sends reads (or writes) to `to`, directly or through other parts. What passes a queue or topic no longer answers a user. */
export function reaches(model: Model, from: string, to: string, kind: Kind): boolean {
  const seen = new Set<string>();
  for (const todo = [from]; todo.length; ) {
    const at = todo.pop()!;
    for (const e of model.edges) {
      if (e.source !== at || e.ratio === 0 || !kinds(e.carries).includes(kind) || seen.has(e.target)) continue;
      seen.add(e.target);
      const type = model.nodes.find((n) => n.id === e.target)!.type;
      if (type !== "queue" && type !== "topic") todo.push(e.target);
    }
  }
  return seen.has(to);
}

/** D38(v), check 2: stores, none of which gets a read from the users. */
export function unread(model: Model): string | null {
  const stores = model.nodes.filter((n) => isStore(n.type)).map((n) => n.id).sort(byId);
  if (!stores.length || stores.some((id) => reaches(model, "client1", id, "reads"))) return null;
  const apis = model.nodes.filter((n) => n.type === "api").map((n) => n.id).sort(byId);
  const api = apis.find((a) => model.edges.some((e) => e.source === a && stores.includes(e.target))) ?? apis[0] ?? "a part that answers users";
  return `80% of requests are reads, but none of them reach ${stores.join(" or ")}: let ${api} read from ${stores.length === 1 ? "it too" : "the one that holds what users ask for"}.`;
}

const callers = (model: Model, id: string) => model.edges.filter((e) => e.target === id && e.source !== id).map((e) => e.source).sort(byId);

/** Caches keep copies of a database before anything else (D38u). */
const FIRST: string[] = ["sql", "nosql"];
const rank = (n: ModelNode) => (FIRST.includes(n.type) ? FIRST.indexOf(n.type) : FIRST.length);

/** What the cache's callers also use is what it should keep copies of: a data store for a cache, anything for a CDN. */
function origin(model: Model, id: string): string | undefined {
  const cdn = model.nodes.find((n) => n.id === id)!.type === "cdn";
  const from = callers(model, id);
  const beside = new Set(model.edges.filter((e) => from.includes(e.source)).map((e) => e.target));
  return model.nodes
    .filter((n) => beside.has(n.id) && n.id !== id && !from.includes(n.id) && (cdn || isStore(n.type)))
    .sort((x, y) => (cdn ? 0 : rank(x) - rank(y)) || byId(x.id, y.id))[0]?.id;
}

/** D38(u): a cache or CDN with nothing behind it gets that part; its callers then only write there directly. */
export function connect(model: Model): { model: Model; steps: string[] } {
  const r = analyze(model);
  const open = r.status === "incomplete" ? r.notices.filter((i) => i.code === "CACHE_NO_ORIGIN").flatMap((i) => i.nodeIds) : [];
  const steps: string[] = [];
  let now = model;
  for (const id of open) {
    const target = origin(now, id);
    if (!target) continue;
    const from = callers(now, id);
    const edges = now.edges.flatMap((e): Edge[] => {
      if (e.target !== target || !from.includes(e.source) || e.carries === "writes") return [e];
      return e.carries === "both" ? [{ ...e, carries: "writes" }] : [];
    });
    now = { ...now, edges: [...edges, { id: `${id}-origin`, source: id, target, ratio: 1, carries: "reads" }] };
    steps.push(`${id}: connected to ${target}`);
  }
  return { model: now, steps };
}
