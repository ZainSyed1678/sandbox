import { findBottlenecks, hiddenBottleneckWarnings } from "./bottlenecks";
import { completenessNotices } from "./completeness";
import { nodeCost } from "./cost";
import { effectiveRatios, rolesOf } from "./effective";
import { clientDemand } from "./demand";
import { forwardPass } from "./forward";
import { potentialPass } from "./potential";
import { recommendationFor } from "./recommend";
import { latencyPass } from "./latency";
import { topoOrder } from "./order";
import { REGISTRY } from "./registry";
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
  const { capacity, baseMs, clients, sql, demand, order, ratios, forward, roles, success } = core(model);
  const potential = potentialPass(order, capacity, edges, ratios, demand, sql);
  const latency = latencyPass(order, forward, baseMs, edges, settings, roles);
  const spofs = findSpofs(model, demand, success, (m) => core(m, order).success); // kills don't change edges ⇒ same order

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

/**
 * Traffic and success only: everything a SPOF re-run needs (D10c). Latency, potential, warnings and
 * SPOFs are left out, so a simulation never starts more simulations.
 */
function core(model: Model, knownOrder?: string[]) {
  const { settings, nodes, edges } = model;
  const capacity: Record<string, number> = {};
  const baseMs: Record<string, number> = {};
  const clients: Record<string, ClientParams> = {};
  const sql: Record<string, SqlParams> = {};
  for (const node of nodes) {
    capacity[node.id] = node.type !== "client" && node.killed ? 0 : capacityOf(node); // D9a: killed ⇒ capacity 0
    if (node.type === "sql") {
      const { readReplicas, replicationCost } = node.params;
      sql[node.id] = { readReplicas, replicationCost, capacity: capacity[node.id]!, primaryKilled: node.primaryKilled === true };
    }
    baseMs[node.id] = node.type === "client" || node.type === "dns" ? 0 : REGISTRY[node.type].baseLatencyMs; // D7: no DNS wait
    if (node.type === "client") clients[node.id] = node.params;
  }

  const demand = clientDemand(settings.totalUsers, clients);
  const order = knownOrder ?? topoOrder(nodes.map((n) => n.id), edges).order;
  const down = new Set(nodes.filter((n) => capacity[n.id] === 0).map((n) => n.id)); // D18b: down ⇔ capacity 0
  const ratios = effectiveRatios(nodes, edges, down);
  const forward = forwardPass(order, capacity, edges, ratios, demand, sql);
  const roles = rolesOf(nodes);
  const success = successPass(order, forward, edges, roles);
  return { capacity, baseMs, clients, sql, demand, order, ratios, forward, roles, success };
}

function capacityOf(node: ModelNode): number {
  switch (node.type) {
    case "client":
    case "dns":
      return Infinity; // internal only: clients accept all their demand; DNS lookups are cached (D7, D17a)
    case "api":
    case "lb":
    case "queue":
    case "worker":
    case "cache":
    case "nosql":
      return node.params.instances * REGISTRY[node.type].capacityPerInstance[node.params.size];
    case "sql":
      return REGISTRY.sql.capacityPerInstance[node.params.size]; // one instance; replicas handled by sqlAccept (D16)
  }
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
