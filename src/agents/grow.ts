// D38(r): the model chooses the parts and connections; code gives the parts that are too small the size their traffic needs.
import { num, total } from "../components/describe";
import { analyze } from "../engine/analyze";
import { recommendationFor } from "../engine/recommend";
import type { Model, ModelNode } from "../engine/types";
import { modelAt } from "../scenarios/scenarios";
import { passesFirst, type Wanted } from "./checks";

/** Full load, not the 70% students are advised: shrinking (D38l) goes to 100% anyway. */
const TARGET = 1;

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One pass over the full demand (D10a), which also shows what an overloaded part hides. A draft that passes 1–4 is left alone. */
export function grow(model: Model, wanted: Wanted): { model: Model; steps: string[] } {
  const steps: string[] = [];
  if (passesFirst(model, wanted, 4)) return { model, steps };
  const r = analyze(modelAt(model, wanted.users));
  if (r.status !== "ok") return { model, steps };
  const nodes = model.nodes.map((n): ModelNode => {
    const rec = recommendationFor(n, r.nodes[n.id]!.potential, TARGET);
    if (rec?.kind === "instances" && rec.needed > rec.current) {
      steps.push(`${n.id}: ${count(rec.current, "instance")} → ${rec.needed}`);
      return { ...n, params: { ...n.params, instances: rec.needed } } as ModelNode;
    }
    if (rec?.kind !== "sql" || n.type !== "sql" || rec.size.needed === null || rec.replicas.needed === null) return n;
    // D21 sizes for load alone; a replica the model asked for may be there for failover, so it stays.
    const readReplicas = Math.max(rec.replicas.needed, rec.replicas.current);
    if (rec.size.needed !== rec.size.current) steps.push(`${n.id}: ${rec.size.current} → ${rec.size.needed}`);
    if (readReplicas !== rec.replicas.current) steps.push(`${n.id}: ${count(rec.replicas.current, "replica")} → ${readReplicas}`);
    if (rec.shards) steps.push(`${n.id}: ${count(rec.shards.current, "shard")} → ${rec.shards.needed}`);
    return { ...n, params: { ...n.params, size: rec.size.needed, readReplicas, ...(rec.shards && { shards: rec.shards.needed }) } };
  });
  return { model: steps.length ? { ...model, nodes } : model, steps };
}

/** Calls an outside service refuses. Behind a queue the users still succeed, so no check shows it: a warning, not a failure. */
export function refusals(model: Model, users: number): string[] {
  const r = analyze(modelAt(model, users));
  if (r.status === "invalid") return [];
  return r.warnings
    .filter((w) => w.code === "EXTERNAL_OVER_LIMIT")
    .flatMap((w) => w.nodeIds)
    .map((id) => {
      const { offered, accepted } = r.nodes[id]!;
      return `${id} refuses ${num(total(offered) - total(accepted))} calls a second: it allows ${num(total(accepted))}.`;
    });
}
