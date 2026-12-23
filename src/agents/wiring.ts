// D38(u), D40(o): code connects a cache with nothing behind it; for the rest, what a draft that doesn't load should connect
// differently. The engine's own sentences are for the editor,
// which highlights the parts; the model needs their names, and it never sees our edge ids.
import { analyze } from "../engine/analyze";
import { byId } from "../engine/order";
import { BEHAVIOUR } from "../engine/registry";
import type { Edge, Issue, Model, ModelNode } from "../engine/types";

export const and = (ids: string[]) => (ids.length <= 1 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

export function wiringLines(model: Model): string[] {
  const r = analyze(model);
  const issues: Issue[] = r.status === "invalid" ? r.errors : r.notices;
  return issues.flatMap((i) => {
    if (i.code === "CACHE_NO_ORIGIN") return i.nodeIds.map((id) => `${id} needs a connection that carries reads to the part whose answers it keeps.`); // connect() found none
    if (i.code === "EDGE_OUT_OF_STORE") return i.edgeIds.map((id) => outOfStore(model, id));
    if (i.code === "UNREACHABLE_NODE") return [`Nothing reaches ${and(i.nodeIds)}: connect a part that gets traffic to ${i.nodeIds.length === 1 ? "it" : "them"}, or leave ${i.nodeIds.length === 1 ? "it" : "them"} out.`];
    return [];
  });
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
    .filter((n) => beside.has(n.id) && n.id !== id && !from.includes(n.id) && (cdn || ["sqlStore", "store"].includes(BEHAVIOUR[n.type])))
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

function outOfStore(model: Model, edgeId: string): string {
  const { source, target } = model.edges.find((e) => e.id === edgeId)!;
  const by = callers(model, source)[0];
  const instead = by && target !== source && by !== target ? ` If ${target} needs data, connect ${by} to it.` : "";
  return `Remove the connection from ${source} to ${target}: ${source} stores data and calls nothing.${instead}`;
}
