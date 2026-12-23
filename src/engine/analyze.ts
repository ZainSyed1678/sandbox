import { findBottlenecks, hiddenBottleneckWarnings } from "./bottlenecks";
import { completenessNotices } from "./completeness";
import { nodeCost } from "./cost";
import { effectiveRatios, fallingBack, rolesOf } from "./effective";
import { outgoingEdges } from "./order";
import { clientDemand } from "./demand";
import { figuresOf } from "./figures";
import { forwardPass } from "./forward";
import { potentialPass } from "./potential";
import { recommendationFor } from "./recommend";
import { latencyPass } from "./latency";
import { topoOrder } from "./order";
import { is } from "./registry";
import { validateSchema } from "./schema";
import { validateStructure } from "./structure";
import { backlogWarnings, externalWarnings, lintWarnings, replicaWarnings } from "./warnings";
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
  const { ratios, forward, success, perRequest, live } = withRetries(design, capacity, sql);
  // D30b: potential and recommendations use the users' demand: a part sized for the target drops nothing, so nothing retries.
  const potential = potentialPass(order, capacity, edges, ratios, demand, sql, live.passThrough, roles.limiterIds);
  // D40f: what live limiters turn away at these loads, apart from every other drop. A stopped one doesn't throttle: it fails.
  const limiting = new Set([...roles.limiterIds].filter((id) => capacity[id]! > 0));
  const allowed = roles.limiterIds.size > 0 ? successPass(order, forward, edges, live.roles, design.outgoing, limiting) : null;
  const latency = latencyPass(order, forward, baseMs, edges, settings, live.roles);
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
    const A = perRequest[id];
    // D30b: each attempt costs one attempt's latency on average (Wald's identity).
    const attemptMs = latency[id]!.endToEndMs;
    const ms = A ? { reads: A.reads * attemptMs.reads, writes: A.writes * attemptMs.writes } : attemptMs;
    const throttled = allowed && turnedAway(allowed[id]!, clients[id]!.retries ?? 0);
    const pop = { demand: demand[id]!, success: success[id]!, throttled, latency: ms, unreliable: latency[id]!.unreliable };
    clientResults[id] = { demand: pop.demand, ...(A && { attempts: scale(pop.demand, A) }), ...outcome([pop]) };
    everyone.push(pop);
  }

  const bottlenecks = findBottlenecks(order, new Map(nodes.map((n) => [n.id, n.type])), nodeResults);

  return {
    status: notices.length > 0 ? "incomplete" : "ok",
    notices,
    warnings: [
      ...lintWarnings(model),
      ...backlogWarnings(roles, edges, forward.nodes),
      ...externalWarnings(nodes, forward.nodes),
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
    baseMs[node.id] = is(node, "source") || is(node, "resolver") ? 0 : is(node, "external") || is(node, "limiter") ? node.params.latencyMs : figuresOf(node).latencyMs; // D7: no DNS wait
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

/**
 * A node's capacity and, for SQL, its pool settings, with its kill switches applied (D9a, D18a).
 * D31b: a killed primary with failover on and R ≥ 1 promotes a replica: a live primary and R − 1 replicas.
 */
function entriesFor(node: ModelNode): { capacity: number; sql?: SqlParams } {
  const capacity = !is(node, "source") && node.killed ? 0 : capacityOf(node); // D9a: killed ⇒ capacity 0
  if (!is(node, "sqlStore")) return { capacity };
  const { readReplicas, replicationCost, failover } = node.params;
  const primaryKilled = node.primaryKilled === true;
  if (primaryKilled && failover && readReplicas >= 1) return { capacity, sql: { readReplicas: readReplicas - 1, replicationCost, capacity, primaryKilled: false } };
  return { capacity, sql: { readReplicas, replicationCost, capacity, primaryKilled } };
}

/**
 * Traffic and success only: everything a SPOF re-run needs (D10c). Latency, potential, warnings and
 * SPOFs are left out, so a simulation never starts more simulations.
 */
function flow(design: ReturnType<typeof prepare>, capacity: Record<string, number>, sql: Record<string, SqlParams>, demand = design.demand) {
  const { nodes, edges, order, roles, outgoing } = design;
  const down = new Set<string>();
  for (const id in capacity) if (capacity[id] === 0) down.add(id); // D18b: down ⇔ capacity 0
  const live = fallingBack(roles, down); // D31c: dead caches with fallback pass requests on, hit rate 0
  const ratios = effectiveRatios(nodes, edges, down, live.roles);
  const forward = forwardPass(order, capacity, edges, ratios, demand, sql, outgoing, live.passThrough);
  const success = successPass(order, forward, edges, live.roles, outgoing);
  return { ratios, forward, success, live };
}

const CLASSES = ["reads", "writes"] as const;
const MAX_ROUNDS = 1000;
const TOLERANCE = 1e-12;
const scale = (f: Flow, a: PerClass<number>): Flow => ({ reads: f.reads * a.reads, writes: f.writes * a.writes });

/** D30b: attempts per request with R retries and per-attempt failure f: 1 + f + … + f^R. */
function attemptsPer(f: number, retries: number): number {
  let sum = 1;
  let term = 1;
  for (let i = 0; i < retries; i++) {
    term *= f;
    sum += term;
  }
  return sum;
}

/** The share of requests that never get through when each try does with probability s: (1 − s)^(R+1). */
const turnedAway = (s: PerClass<number>, retries: number): PerClass<number> => ({ reads: (1 - s.reads) ** (retries + 1), writes: (1 - s.writes) ** (retries + 1) });

/**
 * D30b: traffic and success with client retries, at the least fixed point of
 *   attempts = demand × A(f),  f = 1 − per-attempt success at those attempts.
 * Starting from A = 1, A only rises (more load never raises success, D2), so the rounds converge from below.
 * Nodes and edges carry attempts; each retrying client's success becomes 1 − f^(R+1).
 * `perRequest` holds A for each retrying client (absent otherwise). No client retries ⇒ exactly one plain pass.
 */
function withRetries(design: ReturnType<typeof prepare>, capacity: Record<string, number>, sql: Record<string, SqlParams>) {
  const retrying = Object.entries(design.clients).filter(([, c]) => (c.retries ?? 0) > 0).map(([id, c]) => [id, c.retries!] as const);
  if (retrying.length === 0) return { ...flow(design, capacity, sql), perRequest: {} as Record<string, PerClass<number>> };

  const perRequest: Record<string, PerClass<number>> = Object.fromEntries(retrying.map(([id]) => [id, { reads: 1, writes: 1 }]));
  let result = flow(design, capacity, sql);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let change = 0;
    for (const [id, retries] of retrying) {
      for (const k of CLASSES) {
        const next = attemptsPer(1 - result.success[id]![k], retries);
        change = Math.max(change, Math.abs(next - perRequest[id]![k]));
        perRequest[id]![k] = next;
      }
    }
    if (change <= TOLERANCE && round > 0) break;
    const demand = { ...design.demand };
    for (const [id] of retrying) demand[id] = scale(design.demand[id]!, perRequest[id]!);
    result = flow(design, capacity, sql, demand);
  }
  const success = { ...result.success };
  for (const [id, retries] of retrying) {
    const f = turnedAway(result.success[id]!, retries);
    success[id] = { reads: 1 - f.reads, writes: 1 - f.writes };
  }
  return { ...result, success, perRequest };
}

function capacityOf(node: ModelNode): number {
  if (is(node, "source") || is(node, "resolver")) return Infinity; // internal only: clients accept all their demand; DNS lookups are cached (D7, D17a)
  if (is(node, "external") || is(node, "limiter")) return node.params.limit;
  // One copy per shard; replicas handled by sqlAccept (D16). n shards make both pools n times as large (D40g).
  if (is(node, "sqlStore")) return (node.params.shards ?? 1) * figuresOf(node).capacity;
  return node.params.instances * figuresOf(node).capacity;
}

interface Population {
  demand: Flow;
  success: PerClass<number>;
  /** D40f: null when the design has no limiter. */
  throttled: PerClass<number> | null;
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
    ...(pops.some((p) => p.throttled) && {
      throttled: {
        reads: mean((p) => [[p.demand.reads, p.throttled!.reads]]),
        writes: mean((p) => [[p.demand.writes, p.throttled!.writes]]),
      },
      throttledCombined: mean((p) => [[p.demand.reads, p.throttled!.reads], [p.demand.writes, p.throttled!.writes]]),
    }),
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
