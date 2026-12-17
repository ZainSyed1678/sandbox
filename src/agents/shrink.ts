// D38(l): the model chooses the parts and connections; code shrinks them to the smallest design that still passes 1–4.
import { analyze } from "../engine/analyze";
import type { Model } from "../engine/types";
import { passesFirst, variants, type Wanted } from "./checks";

const monthly = (model: Model) => {
  const r = analyze(model);
  return r.status === "invalid" ? 0 : r.cost.monthlyUsd; // cost doesn't depend on users (D20c)
};

/** Repeatedly apply the variant that saves the most (ties: the order of `variants`) while one passes 1–4. */
export function shrink(model: Model, wanted: Wanted): { model: Model; steps: string[] } {
  const steps: string[] = [];
  if (!passesFirst(model, wanted, 4)) return { model, steps };
  for (let now = model; ; ) {
    const cost = monthly(now);
    let best: { model: Model; step: string; saves: number } | null = null;
    for (const v of variants(now)) {
      if (!passesFirst(v.model, wanted, 4)) continue;
      const saves = cost - monthly(v.model);
      if (!best || saves > best.saves + 1e-9) best = { model: v.model, step: v.step, saves };
    }
    if (!best) return { model: now, steps };
    steps.push(best.step);
    now = best.model;
  }
}
