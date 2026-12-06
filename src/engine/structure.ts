import { findCycle } from "./cycle";
import { byId, reachable, topoOrder } from "./order";
import type { SchemaResult } from "./schema";
import type { Edge, Issue, ModelNode } from "./types";

/**
 * D11 stage 3: graph-level rules, checked only on elements that passed stages 1–2.
 * Edges touching a node that exists but failed earlier are skipped silently, so one
 * mistake is reported once, never as a cascade of follow-on errors.
 */
export function validateStructure(schema: SchemaResult): Issue[] {
  const errors: Issue[] = [];
  const error = (code: Issue["code"], message: string, nodeIds: string[] = [], edgeIds: string[] = []) =>
    errors.push({ code, severity: "error", message, nodeIds, edgeIds });

  // Duplicates
  const duplicateNodes = duplicates(schema.knownNodeIds);
  for (const id of duplicateNodes) error("DUPLICATE_ID", `Two nodes share the id "${id}"`, [id]);
  for (const id of duplicates(schema.edges.map((e) => e.id))) error("DUPLICATE_ID", `Two edges share the id "${id}"`, [], [id]);

  // Only valid, uniquely-identified nodes take part in graph checks.
  const known = new Set(schema.knownNodeIds);
  const usable = new Map<string, ModelNode>();
  const duplicated = new Set(duplicateNodes);
  for (const node of schema.nodes) if (!duplicated.has(node.id)) usable.set(node.id, node);

  const graphEdges: Edge[] = [];
  for (const edge of schema.edges) {
    const missing = [edge.source, edge.target].filter((id) => !known.has(id));
    if (missing.length > 0) {
      error("DANGLING_EDGE", `Edge "${edge.id}" points to a node that doesn't exist: ${missing.join(", ")}`, [], [edge.id]);
      continue;
    }
    const source = usable.get(edge.source);
    const target = usable.get(edge.target);
    if (!source || !target) continue; // endpoint already reported by an earlier stage
    if (target.type === "client") error("EDGE_INTO_CLIENT", `Clients only send traffic; edge "${edge.id}" points into one`, [target.id], [edge.id]);
    if (source.type === "sql") error("EDGE_OUT_OF_STORE", `Databases don't call other services; edge "${edge.id}" leaves one`, [source.id], [edge.id]);
    graphEdges.push(edge);
  }

  // Cycles (D6)
  const { unprocessed } = topoOrder([...usable.keys()], graphEdges);
  const cycle = findCycle(unprocessed, graphEdges);
  if (cycle) {
    error("CYCLE", "Feedback loops aren't supported yet. Remove an edge in the highlighted loop to resume analysis.", cycle.nodeIds, cycle.edgeIds);
  }

  // LB routing (D13): checked on the drawing alone, never on traffic, so errors don't flicker with the slider.
  for (const [lbId, classes] of unroutableLbs(usable, graphEdges)) {
    error("LB_ROUTING_INVALID", `${classes.join(" and ")} can reach load balancer "${lbId}", but none of its edges carry them`, [lbId]);
  }

  // All shares zero (D3)
  const clients = [...usable.values()].filter((n) => n.type === "client");
  if (schema.settings && schema.settings.totalUsers > 0 && clients.length > 0 && clients.every((c) => c.params.userShare === 0)) {
    error("ALL_SHARES_ZERO", "At least one client needs a user share above 0", clients.map((c) => c.id).sort(byId));
  }

  return errors;
}

const CLASSES = ["reads", "writes"] as const;
const carries = (edge: Edge, k: (typeof CLASSES)[number]) => (edge.carries === "both" || edge.carries === k) && edge.ratio > 0;

/**
 * D13: for each class, find every node the class can reach (clients whose readRatio allows it, then
 * along edges that carry it with ratio > 0; users, shares and capacity ignored). An LB that the class
 * reaches, that has outgoing edges, but none carrying the class, can't route it.
 * Returns LB id ⇒ classes it can't route, in ascending LB id order.
 */
function unroutableLbs(nodes: Map<string, ModelNode>, edges: Edge[]): [string, string[]][] {
  const problems = new Map<string, string[]>();
  for (const k of CLASSES) {
    const starts = [...nodes.values()]
      .filter((n) => n.type === "client" && (k === "reads" ? n.params.readRatio > 0 : n.params.readRatio < 1))
      .map((n) => n.id);
    const reached = reachable(starts, edges, (edge) => carries(edge, k));
    for (const node of nodes.values()) {
      if (node.type !== "lb" || !reached.has(node.id)) continue;
      const outgoing = edges.filter((e) => e.source === node.id);
      if (outgoing.length > 0 && !outgoing.some((e) => carries(e, k))) {
        problems.set(node.id, [...(problems.get(node.id) ?? []), k === "reads" ? "Reads" : "Writes"]);
      }
    }
  }
  return [...problems].sort(([a], [b]) => byId(a, b));
}

/** Ids that occur more than once, each reported once, ascending. */
function duplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
  }
  return [...dupes].sort(byId);
}
