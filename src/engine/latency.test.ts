import { describe, expect, it } from "vitest";
import { forwardPass } from "./forward";
import { latencyPass } from "./latency";
import { topoOrder } from "./order";
import { ratiosFor, rolesFor, type RoleSpec } from "./test-helpers";
import type { Carries, Edge, Flow } from "./types";

const e = (source: string, target: string, ratio = 1, carries: Carries = "both"): Edge => ({
  id: `${source}->${target}`,
  source,
  target,
  ratio,
  carries,
});

function run(
  capacity: Record<string, number>,
  baseMs: Record<string, number>,
  edges: Edge[],
  demand: Record<string, Flow>,
  settings = { hopMs: 1, fastFailMs: 1 },
  spec: RoleSpec = {},
) {
  const ids = Object.keys(capacity);
  const { order } = topoOrder(ids, edges);
  const fwd = forwardPass(order, capacity, edges, ratiosFor(ids, edges, spec), demand);
  return latencyPass(order, fwd, baseMs, edges, settings, rolesFor(ids, spec));
}

/** Client (100 rps, 80/20) → API (S = 5) → DB (S = dbMs). */
const skeleton = (apiCap: number, dbCap: number, dbMs = 10, ratio = 1, settings?: { hopMs: number; fastFailMs: number }) =>
  run(
    { client: Infinity, api: apiCap, db: dbCap },
    { client: 0, api: 5, db: dbMs },
    [e("client", "api"), e("api", "db", ratio)],
    { client: { reads: 80, writes: 20 } },
    settings,
  );

/** One node with S = 10, fed `offered` rps (all reads). */
const single = (capacity: number, offered = 100) =>
  run({ client: Infinity, n: capacity }, { client: 0, n: 10 }, [e("client", "n")], { client: { reads: offered, writes: 0 } }).n!;

describe("D4 per-node latency", () => {
  it("idle node: W = S, p50 = S·ln2, p95 = S·ln20", () => {
    const n = run({ n: 1000 }, { n: 10 }, [], {}).n!;
    expect(n.meanMs).toBe(10);
    expect(n.p50Ms).toBeCloseTo(6.931, 3);
    expect(n.p95Ms).toBeCloseTo(29.957, 3);
  });

  it("utilization 0.5 ⇒ W = 2S", () => {
    expect(single(200).meanMs).toBeCloseTo(20);
  });

  it("saturated (load ≥ 100%) ⇒ W capped at 100·S, flagged, no percentiles", () => {
    const n = single(50);
    expect(n.meanMs).toBeCloseTo(1000);
    expect(n.saturated).toBe(true);
    expect(n.percentileStatus).toBe("saturated");
    expect(n.p50Ms).toBeNull();
    expect(n.p95Ms).toBeNull();
  });

  it("saturation threshold: load 0.99 ⇒ saturated, 0.98 ⇒ stable", () => {
    expect(single(100, 99).saturated).toBe(true);
    const stable = single(100, 98);
    expect(stable.saturated).toBe(false);
    expect(stable.p95Ms).not.toBeNull();
  });
});

describe("D4 end-to-end latency", () => {
  it("chain: API (5) → DB (10), hop 1 ⇒ L_API = 16, client = 17", () => {
    const l = skeleton(1e9, 1e9);
    expect(l.api!.endToEndMs.reads).toBeCloseTo(16, 3);
    expect(l.client!.endToEndMs.reads).toBeCloseTo(17, 3);
    expect(l.client!.endToEndMs.writes).toBeCloseTo(17, 3);
  });

  it("fan-out: ratio 3 ⇒ 5 + 3 × (1 + 10) = 38 (sequential calls)", () => {
    expect(skeleton(1e9, 1e9, 10, 3).api!.endToEndMs.reads).toBeCloseTo(38, 3);
  });

  it("partial drop: DB d = 0.5 with W = 20 ⇒ L' = 0.5·20 + 0.5·1 = 10.5, L_API = 16.5", () => {
    // DB offered 100, capacity 50 ⇒ d = 0.5, saturated ⇒ W = 100 × 0.2 = 20
    const l = skeleton(1e9, 50, 0.2);
    expect(l.db!.meanMs).toBeCloseTo(20);
    expect(l.api!.endToEndMs.reads).toBeCloseTo(16.5);
  });

  it("down node ⇒ no percentiles, percentileStatus 'down'", () => {
    const db = skeleton(1e9, 0).db!;
    expect(db.percentileStatus).toBe("down");
    expect(db.p95Ms).toBeNull();
  });

  it("down DB ⇒ calls fail fast: L_API = 5 + 1 + fastFail", () => {
    expect(skeleton(1e9, 0).api!.endToEndMs.reads).toBeCloseTo(7, 3);
    expect(skeleton(1e9, 0, 10, 1, { hopMs: 1, fastFailMs: 3 }).api!.endToEndMs.reads).toBeCloseTo(9, 3);
  });

  it("saturated DB with traffic ⇒ API and client flagged unreliable", () => {
    const l = skeleton(1e9, 50);
    expect(l.api!.unreliable).toEqual({ reads: true, writes: true });
    expect(l.client!.unreliable).toEqual({ reads: true, writes: true });
  });

  it("healthy chain ⇒ not unreliable", () => {
    expect(skeleton(1e9, 1e9).client!.unreliable).toEqual({ reads: false, writes: false });
  });

  it("saturated node on a zero-traffic branch does not flag the caller", () => {
    // c2 saturates the DB; api1 → db has ratio 0, so api1 sends it nothing.
    const l = run(
      { c1: Infinity, c2: Infinity, api1: 1e9, db: 50 },
      { c1: 0, c2: 0, api1: 5, db: 10 },
      [e("c1", "api1"), e("api1", "db", 0), e("c2", "db")],
      { c1: { reads: 10, writes: 0 }, c2: { reads: 100, writes: 0 } },
    );
    expect(l.db!.saturated).toBe(true);
    expect(l.api1!.unreliable.reads).toBe(false);
    expect(l.c2!.unreliable.reads).toBe(true);
  });
});

describe("D4 latency: load balancer and carries", () => {
  it("LB: W = 1, shares ½ / ½ to children L = 10 / 30, hop 1 ⇒ 1 + ½·11 + ½·31 = 22", () => {
    const l = run(
      { client: Infinity, lb: 1e9, a: 1e9, b: 1e9 },
      { client: 0, lb: 1, a: 10, b: 30 },
      [e("client", "lb"), e("lb", "a"), e("lb", "b")],
      { client: { reads: 100, writes: 0 } },
      undefined,
      { lb: ["lb"] },
    );
    expect(l.lb!.endToEndMs.reads).toBeCloseTo(22, 3);
  });

  it("LB with no targets: requests cost W + fastFail (D13)", () => {
    const l = run(
      { client: Infinity, lb: 1e9 },
      { client: 0, lb: 1 },
      [e("client", "lb")],
      { client: { reads: 100, writes: 0 } },
      { hopMs: 1, fastFailMs: 3 },
      { lb: ["lb"] },
    );
    expect(l.lb!.endToEndMs.reads).toBeCloseTo(4, 3);
  });

  it("filtered edge only adds latency to the class it carries", () => {
    const l = run(
      { client: Infinity, api: 1e9, db: 1e9 },
      { client: 0, api: 5, db: 10 },
      [e("client", "api"), e("api", "db", 1, "reads")],
      { client: { reads: 80, writes: 20 } },
    );
    expect(l.api!.endToEndMs.reads).toBeCloseTo(16, 3);
    expect(l.api!.endToEndMs.writes).toBeCloseTo(5, 3);
  });
});

describe("D4/D14 latency: cache", () => {
  const cacheGraph = (edges: Edge[], settings = { hopMs: 1, fastFailMs: 1 }) =>
    run(
      { client: Infinity, cache: 1e9, db: 1e9 },
      { client: 0, cache: 1, db: 20 },
      [e("client", "cache"), ...edges],
      { client: { reads: 80, writes: 20 } },
      settings,
      { cache: { cache: 0.9 } },
    );

  it("reads: W = 1, hit 0.9, miss path L = 20, hop 1 ⇒ 1 + 0.1 × 21 = 3.1; writes ⇒ 1 + 21 = 22", () => {
    const l = cacheGraph([e("cache", "db")]);
    expect(l.cache!.endToEndMs.reads).toBeCloseTo(3.1, 3);
    expect(l.cache!.endToEndMs.writes).toBeCloseTo(22, 3);
  });

  it("D14: no origin ⇒ reads W + 0.1 × fastFail; writes just W", () => {
    const l = cacheGraph([], { hopMs: 1, fastFailMs: 3 });
    expect(l.cache!.endToEndMs.reads).toBeCloseTo(1.3, 3);
    expect(l.cache!.endToEndMs.writes).toBeCloseTo(1, 3);
  });
});

describe("D4/D15 queue latency: publish ack only", () => {
  const q = { queue: ["queue"] };
  const graph = (workerCap: number, workerMs: number) =>
    run(
      { client: Infinity, queue: 1e9, worker: workerCap },
      { client: 0, queue: 5, worker: workerMs },
      [e("client", "queue"), e("queue", "worker")],
      { client: { reads: 0, writes: 100 } },
      { hopMs: 1, fastFailMs: 1 },
      q,
    );

  it("L_queue = W_queue only; the client pays hop + publish = 1 + 5", () => {
    const l = graph(1e9, 50);
    expect(l.queue!.endToEndMs.writes).toBeCloseTo(5, 3);
    expect(l.client!.endToEndMs.writes).toBeCloseTo(6, 3);
  });

  it("worker latency changes don't change upstream latency", () => {
    expect(graph(1e9, 500).client!.endToEndMs.writes).toBeCloseTo(graph(1e9, 50).client!.endToEndMs.writes, 9);
  });

  it("worker at 200%: saturated itself, but the client is not unreliable and its latency is unchanged", () => {
    const l = graph(50, 50);
    expect(l.worker!.saturated).toBe(true);
    expect(l.client!.unreliable.writes).toBe(false);
    expect(l.client!.endToEndMs.writes).toBeCloseTo(6, 3);
  });
});

describe("D7/D17 DNS latency: free hop in, no wait", () => {
  it("Client → DNS → API (W = 5), h = 1 ⇒ L = 6: one paid hop, DNS hop free, no DNS W", () => {
    const l = run(
      { client: Infinity, dns: Infinity, api: 1e9 },
      { client: 0, dns: 0, api: 5 },
      [e("client", "dns"), e("dns", "api")],
      { client: { reads: 80, writes: 20 } },
      { hopMs: 1, fastFailMs: 1 },
      { dns: ["dns"] },
    );
    expect(l.dns!.meanMs).toBe(0);
    expect(l.dns!.endToEndMs.reads).toBeCloseTo(6, 4); // 0 + (1 + 5): the hop out of DNS is paid
    expect(l.client!.endToEndMs.reads).toBeCloseTo(6, 4); // 0 + (0 + 6): the hop into DNS is free
    expect(l.client!.endToEndMs.writes).toBeCloseTo(6, 4);
  });
});

describe("D17b DNS with no targets", () => {
  it("requests fail fast: client L = 0 (free hop) + fastFail", () => {
    const l = run(
      { client: Infinity, dns: Infinity },
      { client: 0, dns: 0 },
      [e("client", "dns")],
      { client: { reads: 80, writes: 20 } },
      { hopMs: 1, fastFailMs: 3 },
      { dns: ["dns"] },
    );
    expect(l.client!.endToEndMs.reads).toBeCloseTo(3);
  });
});
