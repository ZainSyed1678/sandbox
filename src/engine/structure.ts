import { findCycle } from "./cycle";
import { routesClass } from "./effective";
import { byId, reachable, topoOrder } from "./order";
import { BEHAVIOUR, is } from "./registry";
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
    if (is(target, "source")) error("EDGE_INTO_CLIENT", `Clients only send traffic; edge "${edge.id}" points into one`, [target.id], [edge.id]);
    if (is(source, "sqlStore") || is(source, "store")) error("EDGE_OUT_OF_STORE", `Databases don't call other services; edge "${edge.id}" leaves one`, [source.id], [edge.id]);
    if (is(source, "external")) error("EDGE_OUT_OF_STORE", `An external service calls nothing in your design; edge "${edge.id}" leaves one`, [source.id], [edge.id]);
    graphEdges.push(edge);
  }

  // Cycles (D6)
  const { unprocessed } = topoOrder([...usable.keys()], graphEdges);
  const cycle = findCycle(unprocessed, graphEdges);
  if (cycle) {
    error("CYCLE", "Feedback loops aren't supported yet. Remove an edge in the highlighted loop to resume analysis.", cycle.nodeIds, cycle.edgeIds);
  }

  // Splitter routing (D13 LBs, D15 queues, D40e topics): checked on the drawing alone, never on traffic,
  // so errors don't flicker with the slider.
  for (const [id, type, classes] of unroutableSplitters(usable, graphEdges)) {
    const what = classes.join(" and ");
    if (type === "loadBalancer") error("LB_ROUTING_INVALID", `${what} can reach load balancer "${id}", but none of its edges carry them`, [id]);
    else if (type === "resolver") error("DNS_ROUTING_INVALID", `${what} can reach DNS "${id}", but none of its targets take them`, [id]);
    else if (type === "topic") error("TOPIC_ROUTING_INVALID", `${what} can reach topic "${id}", but none of its subscribers take them`, [id]);
    else error("QUEUE_ROUTING_INVALID", `${what} can reach queue "${id}", but none of its consumers take them`, [id]);
  }

  // All shares zero (D3)
  const clients = [...usable.values()].filter((n) => is(n, "source"));
  if (schema.settings && schema.settings.totalUsers > 0 && clients.length > 0 && clients.every((c) => c.params.userShare === 0)) {
    error("ALL_SHARES_ZERO", "At least one client needs a user share above 0", clients.map((c) => c.id).sort(byId));
  }

  return errors;
}

const CLASSES = ["reads", "writes"] as const;

/**
 * D13/D15/D17: for each class, find every node the class can reach (clients whose readRatio allows it, then
 * along edges that carry it with ratio > 0; users, shares and capacity ignored). A splitter (LB, DNS, queue) or topic
 * that the class reaches, that has outgoing edges, but none carrying the class, can't route it.
 * Returns [id, type, classes it can't route], in ascending id order.
 */
type Splitter = "loadBalancer" | "resolver" | "queue" | "topic";
const isSplitter = (node: ModelNode) => ["loadBalancer", "resolver", "queue", "topic"].includes(BEHAVIOUR[node.type]);

function unroutableSplitters(nodes: Map<string, ModelNode>, edges: Edge[]): [string, Splitter, string[]][] {
  const problems = new Map<string, string[]>();
  for (const k of CLASSES) {
    const starts = [...nodes.values()]
      .filter((n) => is(n, "source") && (k === "reads" ? n.params.readRatio > 0 : n.params.readRatio < 1))
      .map((n) => n.id);
    const reached = reachable(starts, edges, (edge) => routesClass(edge, k));
    for (const node of nodes.values()) {
      if (!isSplitter(node) || !reached.has(node.id)) continue;
      const outgoing = edges.filter((e) => e.source === node.id);
      if (outgoing.length > 0 && !outgoing.some((e) => routesClass(e, k))) {
        problems.set(node.id, [...(problems.get(node.id) ?? []), k === "reads" ? "Reads" : "Writes"]);
      }
    }
  }
  return [...problems]
    .sort(([a], [b]) => byId(a, b))
    .map(([id, classes]) => [id, BEHAVIOUR[nodes.get(id)!.type] as Splitter, classes]);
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
