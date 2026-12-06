// Minimal types for M1 (walking skeleton). Grows one milestone at a time.

/** Traffic split by class. Units: requests/sec (or ops/sec at storage). D1, D11. */
export interface Flow {
  reads: number;
  writes: number;
}

/** Per-client workload inputs (D3). Per-client users are derived, never stored. */
export interface ClientParams {
  userShare: number;
  requestsPerUserPerMin: number;
  readRatio: number;
}

/** D2: what one node does with the traffic offered to it. */
export interface Acceptance {
  accepted: Flow;
  /** Share of offered traffic dropped, 0..1. */
  dropFraction: number;
  /** offered / capacity. Can exceed 1. null when capacity is 0 but traffic arrives ("no capacity"). */
  offeredLoad: number | null;
  /** accepted / capacity, always 0..1. */
  utilization: number;
}

/** A directed connection. `carries` arrives in M3. */
export interface Edge {
  id: string;
  source: string;
  target: string;
  /** D1: mean downstream calls per accepted request. */
  ratio: number;
}

/** D6: topological order, plus nodes Kahn could not reach (in or downstream of a cycle). */
export interface TopoResult {
  order: string[];
  unprocessed: string[];
}

/** Per-node result of the forward pass. */
export interface NodeFlow extends Acceptance {
  offered: Flow;
}

export interface ForwardResult {
  nodes: Record<string, NodeFlow>;
  /** Traffic carried by each edge, by edge id. */
  edges: Record<string, Flow>;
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

/** D4: latency results for one node. */
export interface NodeLatency {
  /** W: mean time spent in this node (M/M/1, utilization capped at 0.99). */
  meanMs: number;
  /** Only when stable (not saturated, not down); otherwise null. */
  p50Ms: number | null;
  p95Ms: number | null;
  /** offeredLoad ≥ 0.99: meanMs is a display bound, not an estimate. */
  saturated: boolean;
  /** L: estimated mean latency of a request entering this node, including downstream calls and failures. */
  endToEndMs: PerClass<number>;
  /** A saturated node with traffic sits somewhere on this node's paths. */
  unreliable: PerClass<boolean>;
}

// ---- Model: the engine's only input (D11). Runtime validation arrives in M2. ----

export type Size = "S" | "M" | "L";

export type ModelNode =
  | { id: string; type: "client"; params: ClientParams }
  | { id: string; type: "api"; params: { instances: number; size: Size } }
  | { id: string; type: "sql"; params: { size: Size } }; // readReplicas arrives in M6

export interface Settings extends LatencySettings {
  totalUsers: number;
}

export interface Model {
  settings: Settings;
  nodes: ModelNode[];
  edges: Edge[];
}

// ---- Result ----

/** Success and latency seen by a request population. null = no demand to measure. */
export interface Outcome {
  success: PerClass<number | null>;
  successCombined: number | null;
  latencyMs: PerClass<number | null>;
  latencyCombinedMs: number | null;
  /** A saturated node with traffic is on this population's paths. */
  unreliable: boolean;
}

export interface NodeResult extends NodeFlow {
  success: Success;
  latency: NodeLatency;
}

export interface Result {
  status: "ok"; // "invalid" | "incomplete" arrive in M2
  nodes: Record<string, NodeResult>;
  edges: Record<string, Flow>;
  clients: Record<string, Outcome & { demand: Flow }>;
  overall: Outcome;
}
