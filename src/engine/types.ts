// Engine types. Grows one milestone at a time.
import type { Edge } from "./schema";

/** Traffic split by class. Units: requests/sec (or ops/sec at storage). D1, D11. */
export interface Flow {
  reads: number;
  writes: number;
}

// Model types are inferred from the Zod schemas (D12a).
export type { Carries, ClientParams, Edge, Model, ModelNode, Settings, Size } from "./schema";

/** D11: a validation error, warning or notice. UI, rules and tests match on `code`, never on `message`. */
export interface Issue {
  code:
    | "INVALID_FIELD"
    | "UNKNOWN_COMPONENT_TYPE"
    | "DUPLICATE_ID"
    | "DANGLING_EDGE"
    | "EDGE_INTO_CLIENT"
    | "EDGE_OUT_OF_STORE"
    | "CYCLE"
    | "ALL_SHARES_ZERO"
    | "EMPTY_CANVAS"
    | "NO_CLIENTS"
    | "CLIENT_NOT_CONNECTED"
    | "UNREACHABLE_NODE"
    | "LB_ROUTING_INVALID"
    | "LB_NO_TARGETS"
    | "DNS_ROUTING_INVALID"
    | "DNS_NO_TARGETS"
    | "CACHE_NO_ORIGIN"
    | "QUEUE_ROUTING_INVALID"
    | "QUEUE_NO_CONSUMERS"
    | "QUEUE_BACKLOG"
    | "REPLICATION_PRESSURE"
    | "STALE_READS"
    | "DOUBLE_COUNT_READS";
  severity: "error" | "warning" | "notice";
  message: string;
  nodeIds: string[];
  edgeIds: string[];
}

/** D2: what one node does with the traffic offered to it. */
export interface Acceptance {
  /** D2 table. "down" = capacity 0; explains offeredLoad === null. */
  status: "idle" | "active" | "down";
  accepted: Flow;
  /** Share of offered traffic dropped, 0..1. */
  dropFraction: number;
  /** offered / capacity. Can exceed 1. null when status is "down" and traffic arrives ("no capacity"). */
  offeredLoad: number | null;
  /** accepted / capacity, always 0..1. */
  utilization: number;
}

/** Which nodes have special routing. Derived from the model once, used by every backward pass. */
export interface Roles {
  /** LB-style splitters: load balancers (D1) and DNS (D17b). Weighted split, Σ success, unrouted share fails fast. */
  lbIds: Set<string>;
  /** Queues also split by weight (D15), but consume asynchronously. */
  queueIds: Set<string>;
  /** D7: resolvers. The hop into one is free (D17c). */
  dnsIds: Set<string>;
  /** Caches by id ⇒ hit rate (D1, D5). */
  hitRates: Map<string, number>;
}

/** D6: topological order, plus nodes Kahn could not reach (in or downstream of a cycle). */
export interface TopoResult {
  order: string[];
  unprocessed: string[];
}

/** Per-node result of the forward pass. */
export interface NodeFlow extends Acceptance {
  offered: Flow;
  /** D16: share of each class this node fails. Equal to dropFraction except SQL with replicas. */
  classDrop: PerClass<number>;
  /** D16: SQL only. */
  pools?: SqlPools;
}

/** D5c: one SQL pool. Replica pool: offered.writes is replication traffic. */
export interface PoolFlow extends Acceptance {
  offered: Flow;
}

export interface SqlPools {
  primary: PoolFlow;
  /** null when readReplicas = 0. */
  replicas: PoolFlow | null;
}

/** D11: why a class does or doesn't flow on an edge. "targetDown": a health check (LB or queue) took it out (D9b, D18). */
export type EdgeStatus = "active" | "filtered" | "idle" | "targetDown";

/** D11: per-edge result. */
export interface EdgeResult {
  traffic: Flow;
  effectiveRatio: PerClass<number>;
  status: PerClass<EdgeStatus>;
}

export interface ForwardResult {
  nodes: Record<string, NodeFlow>;
  edges: Record<string, EdgeResult>;
}

/** D2: probability (0..1) that a request accepted into a node's subtree succeeds, per class. */
export interface Success {
  reads: number;
  writes: number;
}

/** Same value for each class. */
export interface PerClass<T> {
  reads: T;
  writes: T;
}

/** D4: global latency settings (ms). */
export interface LatencySettings {
  hopMs: number;
  fastFailMs: number;
}

/** D4: time spent waiting and being served in one node or SQL pool. */
export interface Queueing {
  /** W: mean time spent here (M/M/1, utilization capped at 0.99). */
  meanMs: number;
  /** Only when stable; otherwise null, explained by percentileStatus. */
  p50Ms: number | null;
  p95Ms: number | null;
  percentileStatus: "stable" | "saturated" | "down";
  /** offeredLoad ≥ 0.99: meanMs is a display bound, not an estimate. */
  saturated: boolean;
}

/** D4: latency results for one node. For SQL, the Queueing fields are the binding pool's (D16). */
export interface NodeLatency extends Queueing {
  /** D16: SQL only, per pool. */
  pools?: { primary: Queueing; replicas: Queueing | null };
  /** L: estimated mean latency of a request entering this node, including downstream calls and failures. */
  endToEndMs: PerClass<number>;
  /** A saturated node with traffic sits somewhere on this node's paths. */
  unreliable: PerClass<boolean>;
}

// ---- Result ----

/**
 * Success and latency seen by a request population.
 * status "noDemand" ⇒ every value is null. A single class with no requests is also null.
 */
export interface Outcome {
  status: "ok" | "noDemand";
  success: PerClass<number | null>;
  successCombined: number | null;
  latencyMs: PerClass<number | null>;
  latencyCombinedMs: number | null;
  /** A saturated node with traffic is on this population's paths. */
  unreliable: boolean;
}

/** D16: one SQL pool in the result: its traffic and its latency. */
export type PoolResult = PoolFlow & Queueing;

export interface NodeResult extends Omit<NodeFlow, "pools"> {
  success: Success;
  latency: NodeLatency;
  /** D16: SQL only. */
  pools?: { primary: PoolResult; replicas: PoolResult | null };
}

/** D11: analysis was not run; every independently detectable error is listed. */
export interface InvalidResult {
  status: "invalid";
  errors: Issue[];
}

/** D11: analysis ran. "incomplete" ⇔ notices is non-empty. */
export interface AnalysisResult {
  status: "ok" | "incomplete";
  notices: Issue[];
  warnings: Issue[];
  nodes: Record<string, NodeResult>;
  edges: Record<string, EdgeResult>;
  clients: Record<string, Outcome & { demand: Flow }>;
  overall: Outcome;
}

export type Result = InvalidResult | AnalysisResult;

/** D6: one directed cycle, in traversal order (edgeIds[i] goes from nodeIds[i] to the next node). */
export interface Cycle {
  nodeIds: string[];
  edgeIds: string[];
}
