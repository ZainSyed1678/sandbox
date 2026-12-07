import { findBottlenecks, hiddenBottleneckWarnings } from "./bottlenecks";
import { completenessNotices } from "./completeness";
import { nodeCost } from "./cost";
import { effectiveRatios, rolesOf } from "./effective";
import { outgoingEdges } from "./order";
import { clientDemand } from "./demand";
import { forwardPass } from "./forward";
import { potentialPass } from "./potential";
import { recommendationFor } from "./recommend";
import { latencyPass } from "./latency";
import { topoOrder } from "./order";
import { is, REGISTRY } from "./registry";
import { validateSchema } from "./schema";
import { validateStructure } from "./structure";
import { backlogWarnings, lintWarnings, replicaWarnings } from "./warnings";
import { type SqlParams } from "./sql";
import { findSpofs } from "./spofs";
import { successPass } from "./success";
import type { AnalysisResult, ClientParams, Flow, Model, ModelNode, Outcome, PerClass, Result } from "./types";

/**
 * D11: the engine's single entry point. Pure: no I/O, no mutation, deterministic,
 * never throws on user input. Input is untrusted, so it's validated first:
 * any error ⇒ "invalid" with every detectable error and no analysis.
 */
export function analyze(input: unknown): Result {
  const schema = validateSchema(input);
  const errors = [...schema.errors, ...validateStructure(schema)];
  if (errors.length > 0) return { status: "invalid", errors };

  // No errors ⇒ settings is present and every node and edge passed.
  return run({ settings: schema.settings!, nodes: schema.nodes, edges: schema.edges });
}

/** The analysis itself. The model is valid and acyclic here. */
function run(model: Model): AnalysisResult {
  const { settings, nodes, edges } = model;
  const notices = completenessNotices(model);
  const design = prepare(model);
  const { capacity, baseMs, clients, sql, demand, order, roles } = design;
  const { ratios, forward, success } = flow(design, capacity, sql);
  const potential = potentialPass(order, capacity, edges, ratios, demand, sql);
  const latency = latencyPass(order, forward, baseMs, edges, settings, roles);
  // D10c: each candidate changes one node's capacity or SQL entry; everything else is shared with the baseline.
  const spofs = findSpofs(model, demand, success, (killed) => {
    const one = entriesFor(killed);
    return flow(design, { ...capacity, [killed.id]: one.capacity }, one.sql ? { ...sql, [killed.id]: one.sql } : sql).success;
  });

  const byNodeId = new Map(nodes.map((n) => [n.id, n]));
  const nodeResults: AnalysisResult["nodes"] = {};
  for (const id of order) {
    // D16: each SQL pool's traffic and latency are reported together.
    const { pools, ...flow } = forward.nodes[id]!;
    const { pools: poolLatency, ...nodeLatency } = latency[id]!;
    const { pools: poolPotential, ...nodePotential } = potential[id]!;
    const node = byNodeId.get(id)!;
    nodeResults[id] = { ...flow, success: success[id]!, latency: nodeLatency, potential: nodePotential, monthlyCostUsd: nodeCost(node) };
    const recommendation = recommendationFor(node, nodePotential, settings.targetUtilization);
    if (recommendation) nodeResults[id].recommendation = recommendation;
    if (pools && poolLatency && poolPotential) {
      nodeResults[id].pools = {
        primary: { ...pools.primary, ...poolLatency.primary, potential: poolPotential.primary },
        replicas: pools.replicas &&
          poolLatency.replicas &&
          poolPotential.replicas && { ...pools.replicas, ...poolLatency.replicas, potential: poolPotential.replicas },
      };
    }
  }

  const clientResults: AnalysisResult["clients"] = {};
  const everyone: Population[] = [];
  for (const id of Object.keys(clients)) {
    const pop = { demand: demand[id]!, success: success[id]!, latency: latency[id]!.endToEndMs, unreliable: latency[id]!.unreliable };
    clientResults[id] = { demand: pop.demand, ...outcome([pop]) };
    everyone.push(pop);
  }

  const bottlenecks = findBottlenecks(order, new Map(nodes.map((n) => [n.id, n.type])), nodeResults);

  return {
    status: notices.length > 0 ? "incomplete" : "ok",
    notices,
    warnings: [
      ...lintWarnings(model),
      ...backlogWarnings(roles.queueIds, edges, forward.nodes),
      ...replicaWarnings(forward.nodes),
      ...hiddenBottleneckWarnings(bottlenecks),
    ],
    nodes: nodeResults,
    edges: forward.edges,
    clients: clientResults,
    overall: outcome(everyone),
    bottlenecks,
    spofs,
    cost: { monthlyUsd: Object.values(nodeResults).reduce((sum, n) => sum + n.monthlyCostUsd, 0) },
  };
}

/** Everything about the design that a kill can't change, built once and shared by the SPOF re-runs (D10c). */
function prepare(model: Model) {
  const { settings, nodes, edges } = model;
  const capacity: Record<string, number> = {};
  const baseMs: Record<string, number> = {};
  const clients: Record<string, ClientParams> = {};
  const sql: Record<string, SqlParams> = {};
  for (const node of nodes) {
    const entries = entriesFor(node);
    capacity[node.id] = entries.capacity;
    if (entries.sql) sql[node.id] = entries.sql;
    baseMs[node.id] = is(node, "source") || is(node, "resolver") ? 0 : REGISTRY[node.type].baseLatencyMs; // D7: no DNS wait
    if (is(node, "source")) clients[node.id] = node.params;
  }
  return {
    nodes,
    edges,
    capacity,
    baseMs,
    clients,
    sql,
    demand: clientDemand(settings.totalUsers, clients),
    order: topoOrder(nodes.map((n) => n.id), edges).order,
    roles: rolesOf(nodes),
    outgoing: outgoingEdges(edges),
  };
}

/** A node's capacity and, for SQL, its pool settings, with its kill switches applied (D9a, D18a). */
function entriesFor(node: ModelNode): { capacity: number; sql?: SqlParams } {
  const capacity = !is(node, "source") && node.killed ? 0 : capacityOf(node); // D9a: killed ⇒ capacity 0
  if (!is(node, "sqlStore")) return { capacity };
  const { readReplicas, replicationCost } = node.params;
  return { capacity, sql: { readReplicas, replicationCost, capacity, primaryKilled: node.primaryKilled === true } };
}

/**
 * Traffic and success only: everything a SPOF re-run needs (D10c). Latency, potential, warnings and
 * SPOFs are left out, so a simulation never starts more simulations.
 */
function flow(design: ReturnType<typeof prepare>, capacity: Record<string, number>, sql: Record<string, SqlParams>) {
  const { nodes, edges, demand, order, roles, outgoing } = design;
  const down = new Set<string>();
  for (const id in capacity) if (capacity[id] === 0) down.add(id); // D18b: down ⇔ capacity 0
  const ratios = effectiveRatios(nodes, edges, down, roles);
  const forward = forwardPass(order, capacity, edges, ratios, demand, sql, outgoing);
  const success = successPass(order, forward, edges, roles, outgoing);
  return { ratios, forward, success };
}

function capacityOf(node: ModelNode): number {
  if (is(node, "source") || is(node, "resolver")) return Infinity; // internal only: clients accept all their demand; DNS lookups are cached (D7, D17a)
  if (is(node, "sqlStore")) return REGISTRY[node.type].capacityPerInstance[node.params.size]; // one instance; replicas handled by sqlAccept (D16)
  return node.params.instances * REGISTRY[node.type].capacityPerInstance[node.params.size];
}

interface Population {
  demand: Flow;
  success: PerClass<number>;
  latency: PerClass<number>;
  unreliable: PerClass<boolean>;
}

/**
 * D2/D4 aggregates: demand-weighted means, per class and combined.
 * The population is all generated requests (failures included). No demand ⇒ null.
 */
function outcome(pops: Population[]): Outcome {
  const totalDemand = pops.reduce((sum, p) => sum + p.demand.reads + p.demand.writes, 0);
  const mean = (pick: (p: Population) => [weight: number, value: number][]) => {
    let weight = 0;
    let total = 0;
    for (const p of pops) {
      for (const [w, v] of pick(p)) {
        weight += w;
        total += w * v;
      }
    }
    return weight > 0 ? total / weight : null;
  };
  return {
    status: totalDemand > 0 ? "ok" : "noDemand",
    success: {
      reads: mean((p) => [[p.demand.reads, p.success.reads]]),
      writes: mean((p) => [[p.demand.writes, p.success.writes]]),
    },
    successCombined: mean((p) => [[p.demand.reads, p.success.reads], [p.demand.writes, p.success.writes]]),
    latencyMs: {
      reads: mean((p) => [[p.demand.reads, p.latency.reads]]),
      writes: mean((p) => [[p.demand.writes, p.latency.writes]]),
    },
    latencyCombinedMs: mean((p) => [[p.demand.reads, p.latency.reads], [p.demand.writes, p.latency.writes]]),
    unreliable: pops.some(
      (p) => (p.demand.reads > 0 && p.unreliable.reads) || (p.demand.writes > 0 && p.unreliable.writes),
    ),
  };
}
