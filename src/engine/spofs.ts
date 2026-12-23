import { byId } from "./order";
import { is } from "./registry";
import type { Flow, Model, ModelNode, Spof, Success } from "./types";

const CLASSES = ["reads", "writes"] as const;

/**
 * D10c + D19c: kill each candidate on its own and compare client success with the baseline.
 * n is a SPOF ⇔ some client sends class k, succeeds with k > 0 in the baseline, and gets 0 with n killed.
 *
 * Candidates (not already killed): nodes with instances = 1, every DNS (single provider, D7), every
 * external service (nobody else can run a second copy, D40d) and limiter (D40f), every
 * SQL primary (primary-only kill). Clients never. `successOf` gets the candidate as it would be killed and
 * returns client success for the design with that one change; it must not detect SPOFs itself (no recursion).
 * One traffic-and-success re-run per candidate (D19f benchmark: 200 nodes / 400 edges).
 */
export function findSpofs(
  model: Model,
  demand: Record<string, Flow>,
  baseline: Record<string, Success>,
  successOf: (killed: ModelNode) => Record<string, Success>,
): Spof[] {
  const clientIds = Object.keys(demand).sort(byId);
  const spofs: Spof[] = [];
  for (const node of [...model.nodes].sort((a, b) => byId(a.id, b.id))) {
    const candidate = asCandidate(node);
    if (!candidate) continue;
    const success = successOf(candidate.killed);
    const affected: Spof["affected"] = [];
    for (const clientId of clientIds) {
      for (const k of CLASSES) {
        if (demand[clientId]![k] > 0 && baseline[clientId]![k] > 0 && success[clientId]![k] === 0) affected.push({ clientId, class: k });
      }
    }
    if (affected.length > 0) spofs.push({ nodeId: node.id, part: candidate.part, affected });
  }
  return spofs;
}

/** The node as it would be with the candidate part killed, or null if it isn't a candidate. */
function asCandidate(node: ModelNode): { part: Spof["part"]; killed: ModelNode } | null {
  if (is(node, "source") || node.killed) return null;
  if (is(node, "sqlStore")) return node.primaryKilled ? null : { part: "primary", killed: { ...node, primaryKilled: true } };
  if (is(node, "resolver") || is(node, "external") || is(node, "limiter") || node.params.instances === 1) return { part: "node", killed: { ...node, killed: true } };
  return null;
}
