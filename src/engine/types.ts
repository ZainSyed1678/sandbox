// Engine types. Grows one milestone at a time.
import type { Edge, Size } from "./schema";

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
    | "TOPIC_ROUTING_INVALID"
    | "TOPIC_NO_SUBSCRIBERS"
    | "EXTERNAL_OVER_LIMIT"
    | "REPLICATION_PRESSURE"
    | "STALE_READS"
    | "HIDDEN_BOTTLENECK"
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
  /** Queues also split by weight (D15). */
  queueIds: Set<string>;
  /** Queues and topics: what they feed is asynchronous, so no latency or failure comes back (D15, D40e). */
  asyncIds: Set<string>;
  /** External services and limiters: a fixed time however busy, and never saturated (D40d, D40f). */
  fixedIds: Set<string>;
  /** D40f: what they turn away is throttled, not failed. */
  limiterIds: Set<string>;
  /** D7: resolvers. The hop into one is free (D17c). */
  dnsIds: Set<string>;
  /** Caches by id ⇒ hit rate (D1, D5). */
  hitRates: Map<string, number>;
  /** D31c: caches with `fallback` on. Down, they pass requests on with hit rate 0. */
  fallbackIds: Set<string>;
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
  /** D40f: turned away by a limiter; the rest of what didn't succeed failed. Only when the design has a limiter. */
  throttled?: PerClass<number | null>;
  throttledCombined?: number | null;
  latencyMs: PerClass<number | null>;
  latencyCombinedMs: number | null;
  /** A saturated node with traffic is on this population's paths. */
  unreliable: boolean;
}

/** D10a/D19a: what a node or pool would receive if nothing upstream dropped (kills still apply). */
export interface Potential {
  demand: Flow;
  /** demand / real capacity. Unlimited capacity ⇒ 0; capacity 0 with demand ⇒ null (D2). */
  offeredLoad: number | null;
}

/** D16: one SQL pool in the result: its traffic, latency and potential. */
export type PoolResult = PoolFlow & Queueing & { potential: Potential };

export interface NodeResult extends Omit<NodeFlow, "pools"> {
  success: Success;
  latency: NodeLatency;
  potential: Potential;
  /** D20b: USD/month. Unchanged when killed (D9). */
  monthlyCostUsd: number;
  /** D19d: present only when something would change. */
  recommendation?: Recommendation;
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
  /** D30b: `attempts` (demand × attempts per request) only when the client retries. */
  clients: Record<string, Outcome & { demand: Flow; attempts?: Flow }>;
  overall: Outcome;
  /** D10b: highest current and highest potential offered load; null when nothing has load. */
  bottlenecks: { current: Bottleneck | null; potential: Bottleneck | null };
  /** D10c: ascending node id. */
  spofs: Spof[];
  /** D20e: sum of every node's monthlyCostUsd. */
  cost: { monthlyUsd: number };
}

export type Result = InvalidResult | AnalysisResult;

/** D10d/D19d: how many instances (or what SQL size and replica count) would run at τ. */
export type Recommendation =
  | { kind: "instances"; current: number; needed: number; scaleDown: boolean; /** D20e: negative when scaling down. */ monthlyCostDeltaUsd: number }
  | {
      kind: "sql";
      /** needed null ⇒ not even 100 shards can take the writes (D40g). */
      size: { current: Size; needed: Size | null };
      /** needed null ⇒ replicas can't keep up with replication at that size. */
      replicas: { current: number; needed: number | null };
      /** D40g: only when more shards are needed. */
      shards?: { current: number; needed: number };
      /** D20e: null when size or replicas needed is null (no design fixes it). */
      monthlyCostDeltaUsd: number | null;
    };

/** D10c/D19c: killing this node (or SQL primary) takes these clients' classes from > 0 to 0 success. */
export interface Spof {
  nodeId: string;
  part: "node" | "primary";
  affected: { clientId: string; class: "reads" | "writes" }[];
}

/** D10b/D19a: the node (or SQL pool) with the highest offered load. */
export interface Bottleneck {
  nodeId: string;
  pool: "primary" | "replicas" | null;
  offeredLoad: number;
}

/** D6: one directed cycle, in traversal order (edgeIds[i] goes from nodeIds[i] to the next node). */
export interface Cycle {
  nodeIds: string[];
  edgeIds: string[];
}
