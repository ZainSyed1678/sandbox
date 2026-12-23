import type { ModelNode } from "./types";

/** D8/D22a: what each component type does. Engine rules test the behaviour, never the type name. */
export const BEHAVIOUR = {
  client: "source",
  dns: "resolver",
  lb: "loadBalancer",
  api: "compute",
  worker: "compute",
  queue: "queue",
  cache: "cache",
  sql: "sqlStore",
  nosql: "store",
  search: "store",
  cdn: "cache",
  gateway: "compute",
  objectStorage: "store",
  external: "external",
  topic: "topic",
  limiter: "limiter",
} as const satisfies Record<ModelNode["type"], string>;

export type Behaviour = (typeof BEHAVIOUR)[ModelNode["type"]];
type TypesWith<B extends Behaviour> = { [T in ModelNode["type"]]: (typeof BEHAVIOUR)[T] extends B ? T : never }[ModelNode["type"]];
/** Narrows like `node.type === "cache"`, but covers every type with that behaviour. */
export const is = <B extends Behaviour>(node: ModelNode, behaviour: B): node is Extract<ModelNode, { type: TypesWith<B> }> =>
  BEHAVIOUR[node.type] === behaviour;

/**
 * D40b: what each part's capacity, latency and price are worked out from (figures.ts). Milliseconds, requests a second, USD a month.
 * A part on a machine: work per request keeps a core busy, waiting doesn't. A rented part: the provider's limit. A unit: a core, or one block of that limit.
 * D8 limits: the CDN has no geography (one logical cache, one hit rate, reads only); the gateway is a plain hop
 * (no auth, routing rules or throttling); object storage has no per-object limits and no egress modelling;
 * the search index is never behind the database, every search costs the same, and its size doesn't matter (D40c).
 * The external service has its own figures on the node, no size: its latency is fixed, callers never retry it,
 * and a slow provider doesn't tie them up (D40d).
 * The rate limiter has its own figures too: one total limit, not one per user, and no bursts (D40f).
 * Round estimates, not a provider's figures (D40k). DNS (flat) and client (free) prices live in cost.ts.
 */
export const ASSUMPTIONS = {
  api: { workMs: 4, waitMs: 1, pricePerUnit: 50 },
  lb: { workMs: 0.2, waitMs: 0.8, pricePerUnit: 20 },
  queue: { limitPerUnit: 5000, latencyMs: 5, pricePerUnit: 30 },
  topic: { limitPerUnit: 5000, latencyMs: 5, pricePerUnit: 30 },
  worker: { workMs: 20, waitMs: 30, pricePerUnit: 50 },
  cache: { workMs: 0.04, waitMs: 0.46, pricePerUnit: 40 },
  sql: { workMs: 2, waitMs: 8, pricePerUnit: 100 },
  nosql: { workMs: 0.5, waitMs: 4.5, pricePerUnit: 80 },
  search: { workMs: 5, waitMs: 5, pricePerUnit: 80 },
  cdn: { limitPerUnit: 50000, latencyMs: 1, pricePerUnit: 50 },
  gateway: { workMs: 0.4, waitMs: 1.6, pricePerUnit: 30 },
  objectStorage: { limitPerUnit: 20000, latencyMs: 20, pricePerUnit: 20 },
} as const;
