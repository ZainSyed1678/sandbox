// D36: Question my design. Code chooses every question and works out every figure; the AI only rewords them.
// Pure: reads the engine, never changes the design on the pad.
import { num, outcomeShares, pct, share, TARGET, total } from "../components/describe";
import { analyze } from "../engine/analyze";
import { is } from "../engine/registry";
import type { AnalysisResult, Edge, Model, ModelNode } from "../engine/types";
import { review } from "../review/review";
import { freeId } from "../store/design";
import { busiest, compareVersions, tell, type Comparison, type Situation, type Told } from "./facts";

export type Rule = "OVERLOADED" | "NEAR_CAPACITY" | "SPOF" | "REVIEW" | "CACHE_OR_REPLICA" | "QUEUE_OR_DIRECT" | "DIRECT_OR_QUEUE" | "SQL_OR_NOSQL";
export interface AskedQuestion {
  rule: Rule;
  ids: string[];
  /** The code's own wording, used whenever the AI's isn't. */
  plain: string;
  /** What the model may use, and the figures its wording is checked against (D35c). */
  facts: Told;
  /** Other styles only: the versions side by side, and what their numbers don't show. */
  comparison?: Comparison;
  note?: string;
}

const EPS = 1e-9;
/** D36c: shown under the table. Written here, never by the AI: the engine can't check these claims. */
const NOTES = {
  CACHE_OR_REPLICA: "A cache can return old data until it expires and needs code to fill it. A replica is the same data a moment behind, needs no code change, but costs a whole database.",
  QUEUE_OR_DIRECT: "With a queue the caller answers before the work is done, so results arrive later, and a spike becomes a backlog instead of failures. A direct call is simpler and the work is done when the caller answers, but a slow worker now fails users.",
  SQL_OR_NOSQL: "NoSQL has no joins and usually no transactions across rows: tables are designed around the questions the app asks. The engine doesn't model NoSQL's own copies, so it shows none of their cost or delay.",
};

const plainQuestion = (rule: Rule, ids: string[], plain: string, model: Model): AskedQuestion => ({ rule, ids, plain, facts: tell([[plain, ids]], model) });

/** D36b, in order: capacity, single points of failure by id, review findings. */
function weakParts({ model, result }: Situation & { result: AnalysisResult }): AskedQuestion[] {
  const list: AskedQuestion[] = [];
  const top = busiest(model, result).find((n) => n.type !== "limiter" && result.nodes[n.id]!.offeredLoad !== null); // D40f: a limiter's limit is chosen
  const load = top ? result.nodes[top.id]!.offeredLoad! : 0;
  if (top && load > 1 + EPS) {
    const res = result.nodes[top.id]!;
    const backlog = result.warnings.some((w) => w.code === "QUEUE_BACKLOG" && w.nodeIds?.includes(top.id));
    list.push(plainQuestion("OVERLOADED", [top.id], backlog
      ? `${top.id} is at ${pct(load)}, so its backlog grows by ${num(total(res.offered) - total(res.accepted))} messages a second. What happens to that work?`
      : top.type === "external"
        ? `${top.id} is at ${pct(load)} of its limit, so it refuses ${num(total(res.offered) - total(res.accepted))} calls a second. What happens to those?`
        : `${top.id} is at ${pct(load)}, so ${outcomeShares(result.overall).fail} of requests fail. What is sending it more than it can handle?`, model));
  } else if (top && load >= TARGET - EPS) {
    const users = model.settings.totalUsers / load;
    list.push(plainQuestion("NEAR_CAPACITY", [top.id], `${top.id} is at ${pct(load)}. At ${num(users)} users it reaches 100%. What would you change before then?`, model));
  }

  const now = result.overall.successCombined;
  const spofs = [...result.spofs].sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : a.part === "node" ? -1 : 1));
  for (const { nodeId, part } of spofs) {
    const flag = part === "primary" ? "primaryKilled" : "killed";
    const down = analyze({ ...model, nodes: model.nodes.map((n) => (n.id === nodeId ? ({ ...n, [flag]: true } as ModelNode) : n)) });
    if (down.status !== "ok" || now === null || down.overall.successCombined === null) continue;
    const name = part === "primary" ? `${nodeId}'s primary` : nodeId;
    list.push(plainQuestion("SPOF", [nodeId], `If ${name} fails, ${share(down.overall.successCombined)} of requests succeed instead of ${share(now)}. What would keep them working?`, model));
  }

  for (const f of review(model, result)) list.push(plainQuestion("REVIEW", f.nodeIds, `${f.title} (${f.nodeIds.join(", ")}). What could go wrong with that?`, model));
  return list;
}

/** Another version of the design, if the engine accepts it. */
const run = (model: Model) => {
  const result = analyze(model);
  return result.status === "ok" ? { model, result } : null;
};
const other = (rule: Rule, ids: string[], plain: string, base: Situation & { result: AnalysisResult }, versions: { label: string; says: string; model: Model }[], note: string): AskedQuestion | null => {
  const ran = versions.map((v) => ({ label: v.label, says: v.says, ...run(v.model) }));
  if (ran.some((v) => !("result" in v) || !v.result)) return null;
  const compared = compareVersions(base, ran as Parameters<typeof compareVersions>[1], plain);
  const intro = tell([[plain, ids]], base.model);
  return { rule, ids, plain, comparison: compared.comparison, note, facts: { text: `${intro.text}\n${compared.text}`, figures: [...intro.figures, ...compared.figures] } };
};
const withNode = (model: Model, id: string, change: (n: ModelNode) => ModelNode): Model => ({ ...model, nodes: model.nodes.map((n) => (n.id === id ? change(n) : n)) });

/** D36c, in order: cache or replica, queue or direct call, direct call or queue, SQL or NoSQL; each by ascending id. */
function otherStyles(base: Situation & { result: AnalysisResult }): AskedQuestion[] {
  const { model, result } = base;
  const nodes = [...model.nodes].sort((a, b) => (a.id < b.id ? -1 : 1));
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const into = (id: string) => model.edges.filter((e) => e.target === id && e.ratio > 0);
  const outOf = (id: string) => model.edges.filter((e) => e.source === id && e.ratio > 0);
  const ids = model.nodes.map((n) => n.id);
  const found: (AskedQuestion | null)[] = [];

  for (const db of nodes) {
    if (db.type !== "sql") continue;
    const res = result.nodes[db.id];
    const readLoad = res?.pools?.replicas ? res.pools.replicas.offeredLoad : res?.offeredLoad;
    const cached = into(db.id).some((e) => is(byId.get(e.source)!, "cache"));
    if (cached || readLoad === null || readLoad === undefined || readLoad < TARGET - EPS) continue;
    const cache = freeId("cache", ids);
    const edges = model.edges.flatMap((e): Edge[] => {
      if (e.target !== db.id || e.carries === "writes") return [e];
      const reads: Edge = { ...e, id: `${e.source}->${cache}`, target: cache, carries: "reads" };
      return e.carries === "reads" ? [reads] : [reads, { ...e, carries: "writes" }];
    });
    found.push(other("CACHE_OR_REPLICA", [db.id], `${db.id} is at ${pct(res!.offeredLoad)}. Would you add a read replica or a cache?`, base, [
      { label: "One more replica", says: "With one more replica", model: withNode(model, db.id, (n) => ({ ...n, params: { ...n.params, readReplicas: (n as Extract<ModelNode, { type: "sql" }>).params.readReplicas + 1 } }) as ModelNode) },
      {
        label: "A cache",
        says: "With a cache",
        model: {
          ...model,
          nodes: [...model.nodes, { id: cache, type: "cache", params: { instances: 1, size: "M", hitRate: 0.8 } }],
          edges: [...edges, { id: `${cache}->${db.id}`, source: cache, target: db.id, ratio: 1, carries: "reads" }],
        },
      },
    ], NOTES.CACHE_OR_REPLICA));
  }

  for (const q of nodes) {
    if (q.type !== "queue") continue;
    const [pub, ...morePub] = into(q.id);
    const [con, ...moreCon] = outOf(q.id);
    if (!pub || !con || morePub.length || moreCon.length || byId.get(con.target)?.type !== "worker") continue;
    if (model.edges.some((e) => e.source === pub.source && e.target === con.target)) continue;
    found.push(other("QUEUE_OR_DIRECT", [q.id], `What if ${pub.source} called ${con.target} directly instead of through ${q.id}?`, base, [
      {
        label: "Direct call",
        says: "With a direct call",
        model: { ...model, nodes: model.nodes.filter((n) => n.id !== q.id), edges: [...model.edges.filter((e) => e !== pub && e !== con), { ...pub, id: `${pub.source}->${con.target}`, target: con.target }] },
      },
    ], NOTES.QUEUE_OR_DIRECT));
  }

  for (const w of nodes) {
    if (w.type !== "worker") continue;
    const direct = into(w.id).filter((e) => !["queue", "topic"].includes(byId.get(e.source)?.type ?? ""));
    if (!direct.length) continue;
    const queue = freeId("queue", ids);
    const callers = direct.map((e) => e.source);
    found.push(other("DIRECT_OR_QUEUE", [w.id], `What if a queue sat between ${callers.join(", ")} and ${w.id}?`, base, [
      {
        label: "With a queue",
        says: "With a queue",
        model: {
          ...model,
          nodes: [...model.nodes, { id: queue, type: "queue", params: { instances: 1, size: "M" } }],
          edges: [...model.edges.map((e) => (direct.includes(e) ? { ...e, id: `${e.source}->${queue}`, target: queue } : e)), { id: `${queue}->${w.id}`, source: queue, target: w.id, ratio: 1, carries: "both" }],
        },
      },
    ], NOTES.QUEUE_OR_DIRECT));
  }

  for (const db of nodes) {
    if (db.type !== "sql") continue;
    found.push(other("SQL_OR_NOSQL", [db.id], `What if ${db.id} were a NoSQL store instead of SQL?`, base, [
      {
        label: "NoSQL instead",
        says: "As a NoSQL store",
        model: withNode(model, db.id, (n) => {
          const sql = n as Extract<ModelNode, { type: "sql" }>;
          return { id: sql.id, type: "nosql", params: { instances: (sql.params.shards ?? 1) * (1 + sql.params.readReplicas), size: sql.params.size }, ...(sql.killed ? { killed: true } : {}) } as ModelNode;
        }),
      },
    ], NOTES.SQL_OR_NOSQL));
  }
  return found.filter((q): q is AskedQuestion => q !== null);
}

/** D36d: the whole list in asking order: a weak part, another style, a weak part, and so on. In a scenario, weak parts only (D36f). */
export function questionsFor(s: Situation): AskedQuestion[] {
  if (s.result.status !== "ok") return [];
  const base = { ...s, result: s.result };
  const weak = weakParts(base);
  const styles = s.goals ? [] : otherStyles(base);
  const list: AskedQuestion[] = [];
  for (let turn = 0; weak.length || styles.length; turn++) {
    const [first, second] = turn % 3 === 1 ? [styles, weak] : [weak, styles];
    list.push((first.length ? first : second).shift()!);
  }
  return list;
}

/** The next 3 from `start`, wrapping to the beginning. */
export function pick(list: AskedQuestion[], start: number): { questions: AskedQuestion[]; next: number } {
  if (!list.length) return { questions: [], next: 0 };
  const count = Math.min(3, list.length);
  const questions = Array.from({ length: count }, (_, i) => list[(start + i) % list.length]!);
  return { questions, next: (start + count) % list.length };
}
