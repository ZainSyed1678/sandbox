import { z } from "zod";
import type { Issue } from "./types";

// D11 stages 1–2 + D12a. The model's TypeScript types are inferred from these schemas.
// z.number() rejects NaN and ±Infinity in Zod 4, so every number here is finite.

const nonNegative = z.number().min(0);
const id = z.string().min(1);
const SizeSchema = z.enum(["S", "M", "L"]);

const ClientParamsSchema = z.object({
  userShare: nonNegative,
  requestsPerUserPerMin: nonNegative,
  readRatio: z.number().min(0).max(1),
  /** D30a: tries again after a failure, 0–5; absent ⇒ 0. */
  retries: z.number().int().min(0).max(5).optional(),
});

// D31a: a dead cache passes requests to its origin; absent ⇒ false.
const fallback = z.boolean().optional();

// D9a/D18a: kill switch on every non-client node; absent ⇒ false. Parameters stay untouched.
const killed = z.boolean().optional();

// D40b: a node's own values for its part's assumptions; absent ⇒ the default. Another part's input is refused.
// The outer limits keep every result finite.
const amount = z.number().min(0).max(1e9);
const divisor = z.number().min(1e-6).max(1e9);
const cores = z.strictObject({ workMs: divisor.optional(), waitMs: amount.optional(), pricePerUnit: amount.optional() }).optional();
const rented = z.strictObject({ limitPerUnit: divisor.optional(), latencyMs: amount.optional(), pricePerUnit: amount.optional() }).optional();

const NODE_SCHEMAS = {
  client: z.object({ id, type: z.literal("client"), params: ClientParamsSchema }),
  api: z.object({ id, type: z.literal("api"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: cores }) }),
  lb: z.object({ id, type: z.literal("lb"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: cores }) }),
  queue: z.object({ id, type: z.literal("queue"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: rented }) }),
  worker: z.object({ id, type: z.literal("worker"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: cores }) }),
  // D7/D17: transparent resolver, nothing to configure.
  dns: z.object({ id, type: z.literal("dns"), killed, params: z.object({}).default({}) }),
  // D5d: evenly sharded, so instances add capacity.
  nosql: z.object({ id, type: z.literal("nosql"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: cores }) }),
  // D40c: like NoSQL, a store that spreads its load over its instances.
  search: z.object({ id, type: z.literal("search"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: cores }) }),
  // D40e: a queue's figures, but every subscriber gets a copy.
  topic: z.object({ id, type: z.literal("topic"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: rented }) }),
  // D40d: someone else's service: a quota, a fixed time and a flat price. No size or instances.
  external: z.object({
    id,
    type: z.literal("external"),
    killed,
    params: z.object({ limit: divisor.default(100), latencyMs: amount.default(200), monthlyUsd: amount.default(0) }),
  }),
  // D40f: passes on at most `limit` a second. No size or instances.
  limiter: z.object({
    id,
    type: z.literal("limiter"),
    killed,
    params: z.object({ limit: divisor.default(1000), latencyMs: amount.default(1), monthlyUsd: amount.default(20) }),
  }),
  // D22b: Phase 1b components take the parameters of their behaviour twin.
  gateway: z.object({ id, type: z.literal("gateway"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: cores }) }),
  objectStorage: z.object({ id, type: z.literal("objectStorage"), killed, params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: rented }) }),
  cdn: z.object({
    id,
    type: z.literal("cdn"),
    killed,
    params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: rented, hitRate: z.number().min(0).max(1), fallback }),
  }),
  cache: z.object({
    id,
    type: z.literal("cache"),
    killed,
    params: z.object({ instances: z.number().int().min(1), size: SizeSchema, assumptions: cores, hitRate: z.number().min(0).max(1), fallback }),
  }),
  sql: z.object({
    id,
    type: z.literal("sql"),
    killed,
    primaryKilled: z.boolean().optional(), // D9a: writes fail, replicas keep serving reads
    // D5c: R = 0 ⇒ primary only. replicationCost: replica work per replicated write (1 = same as the write).
    params: z.object({
      size: SizeSchema,
      assumptions: cores,
      readReplicas: z.number().int().min(0).default(0),
      replicationCost: z.number().min(0).default(1),
      shards: z.number().int().min(1).max(100).optional(), // D40g: each with its own primary and R replicas; absent ⇒ 1
      failover: z.boolean().optional(), // D31a: a killed primary promotes a replica; absent ⇒ false
    }),
  }),
};
const NodeSchema = z.discriminatedUnion("type", [
  NODE_SCHEMAS.client,
  NODE_SCHEMAS.api,
  NODE_SCHEMAS.lb,
  NODE_SCHEMAS.queue,
  NODE_SCHEMAS.worker,
  NODE_SCHEMAS.cache,
  NODE_SCHEMAS.dns,
  NODE_SCHEMAS.sql,
  NODE_SCHEMAS.nosql,
  NODE_SCHEMAS.search,
  NODE_SCHEMAS.cdn,
  NODE_SCHEMAS.gateway,
  NODE_SCHEMAS.objectStorage,
  NODE_SCHEMAS.external,
  NODE_SCHEMAS.topic,
  NODE_SCHEMAS.limiter,
]);

const CarriesSchema = z.enum(["both", "reads", "writes"]);
/** D1 ratio (LB: weight), D5 carries filter (default "both"). */
const EdgeSchema = z.object({ id, source: id, target: id, ratio: nonNegative, carries: CarriesSchema.default("both") });
const SettingsSchema = z.object({
  totalUsers: nonNegative,
  hopMs: nonNegative,
  fastFailMs: nonNegative,
  // D19e: τ for scaling recommendations; absent ⇒ 0.7.
  targetUtilization: z.number().gt(0).max(1).optional(),
});
const ShapeSchema = z.object({ settings: z.unknown(), nodes: z.array(z.unknown()), edges: z.array(z.unknown()) });

export type Size = z.infer<typeof SizeSchema>;
export type ClientParams = z.infer<typeof ClientParamsSchema>;
export type ModelNode = z.infer<typeof NodeSchema>;
export type Edge = z.infer<typeof EdgeSchema>;
export type Carries = z.infer<typeof CarriesSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
export interface Model {
  settings: Settings;
  nodes: ModelNode[];
  edges: Edge[];
}

export interface SchemaResult {
  /** Present only if settings passed. */
  settings: Settings | null;
  /** Every node id present in the input, valid or not, with repeats (stage 3: duplicates, dangling edges). */
  knownNodeIds: string[];
  /** The nodes and edges that passed, in input order; stage 3 checks only these. */
  nodes: ModelNode[];
  edges: Edge[];
  errors: Issue[];
}

/** Validates each part independently so every detectable error is reported at once. */
export function validateSchema(input: unknown): SchemaResult {
  const result: SchemaResult = { settings: null, knownNodeIds: [], nodes: [], edges: [], errors: [] };

  const shape = ShapeSchema.safeParse(input);
  if (!shape.success) {
    result.errors.push(...toIssues(shape.error, "model", [], []));
    return result;
  }

  const settings = SettingsSchema.safeParse(shape.data.settings);
  if (settings.success) result.settings = settings.data;
  else result.errors.push(...toIssues(settings.error, "settings", [], []));

  shape.data.nodes.forEach((raw, i) => {
    const nodeId = idOf(raw);
    if (nodeId) result.knownNodeIds.push(nodeId);
    const where = nodeId ? `node "${nodeId}"` : `nodes[${i}]`;
    const type = (raw as { type?: unknown } | null)?.type;
    if (typeof type === "string" && !(type in NODE_SCHEMAS)) {
      result.errors.push(issue("UNKNOWN_COMPONENT_TYPE", `${where}: unknown component type "${type}"`, nodeId ? [nodeId] : [], []));
      return;
    }
    const parsed = NodeSchema.safeParse(raw);
    if (parsed.success) result.nodes.push(parsed.data);
    else result.errors.push(...toIssues(parsed.error, where, nodeId ? [nodeId] : [], []));
  });

  shape.data.edges.forEach((raw, i) => {
    const edgeId = idOf(raw);
    const parsed = EdgeSchema.safeParse(raw);
    if (parsed.success) result.edges.push(parsed.data);
    else result.errors.push(...toIssues(parsed.error, edgeId ? `edge "${edgeId}"` : `edges[${i}]`, [], edgeId ? [edgeId] : []));
  });

  return result;
}

function idOf(raw: unknown): string | null {
  const value = (raw as { id?: unknown } | null)?.id;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function toIssues(error: z.ZodError, where: string, nodeIds: string[], edgeIds: string[]): Issue[] {
  return error.issues.map((i) => {
    const path = i.path.length > 0 ? `.${i.path.join(".")}` : "";
    return issue("INVALID_FIELD", `${where}${path}: ${i.message}`, nodeIds, edgeIds);
  });
}

function issue(code: Issue["code"], message: string, nodeIds: string[], edgeIds: string[]): Issue {
  return { code, severity: "error", message, nodeIds, edgeIds };
}
