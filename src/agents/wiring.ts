// D40(o): what a draft that doesn't load should connect differently. The engine's own sentences are for the editor,
// which highlights the parts; the model needs their names, and it never sees our edge ids.
import { analyze } from "../engine/analyze";
import { byId } from "../engine/order";
import { BEHAVIOUR } from "../engine/registry";
import type { Issue, Model } from "../engine/types";

const and = (ids: string[]) => (ids.length <= 1 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

export function wiringLines(model: Model): string[] {
  const r = analyze(model);
  const issues: Issue[] = r.status === "invalid" ? r.errors : r.notices;
  return issues.flatMap((i) => {
    if (i.code === "CACHE_NO_ORIGIN") return i.nodeIds.map((id) => origin(model, id));
    if (i.code === "EDGE_OUT_OF_STORE") return i.edgeIds.map((id) => outOfStore(model, id));
    if (i.code === "UNREACHABLE_NODE") return [`Nothing reaches ${and(i.nodeIds)}: connect a part that gets traffic to ${i.nodeIds.length === 1 ? "it" : "them"}, or leave ${i.nodeIds.length === 1 ? "it" : "them"} out.`];
    return [];
  });
}

const callers = (model: Model, id: string) => model.edges.filter((e) => e.target === id && e.source !== id).map((e) => e.source).sort(byId);

/** What the cache's callers also use is what it should keep copies of: a data store for a cache, anything for a CDN. */
function origin(model: Model, id: string): string {
  const node = model.nodes.find((n) => n.id === id)!;
  const from = callers(model, id);
  const fits = (target: string) => {
    const n = model.nodes.find((x) => x.id === target);
    return n !== undefined && target !== id && (node.type === "cdn" || ["sqlStore", "store"].includes(BEHAVIOUR[n.type]));
  };
  const beside = model.edges.filter((e) => from.includes(e.source) && fits(e.target)).sort((a, b) => byId(a.target, b.target));
  const target = beside[0]?.target;
  if (!target) return `${id} needs a connection that carries reads to the part whose answers it keeps.`;
  const round = beside.filter((e) => e.target === target && e.carries !== "writes").map((e) => e.source);
  return [`Add a connection from ${id} to ${target} that carries reads.`, ...[...new Set(round)].sort(byId).map((s) => `The connection from ${s} to ${target} must carry writes only.`)].join(" ");
}

function outOfStore(model: Model, edgeId: string): string {
  const { source, target } = model.edges.find((e) => e.id === edgeId)!;
  const by = callers(model, source)[0];
  const instead = by && target !== source && by !== target ? ` If ${target} needs data, connect ${by} to it.` : "";
  return `Remove the connection from ${source} to ${target}: ${source} stores data and calls nothing.${instead}`;
}
