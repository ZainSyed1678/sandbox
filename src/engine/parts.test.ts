// D40d–g: external service, topic, rate limiter and sharding. Hand-calculated in D40j.
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { sqlRecommendation } from "./recommend";
import type { AnalysisResult, Carries, Edge, Model, ModelNode, Result, Size } from "./types";

const ok = (r: Result): AnalysisResult => {
  if (r.status !== "ok") throw new Error(JSON.stringify(r));
  return r;
};
const codes = (r: Result) => (r.status === "invalid" ? r.errors : r.notices).map((i) => i.code);
const client = (readRatio = 0.8): ModelNode => ({ id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio } });
const M = (instances = 1) => ({ instances, size: "M" as const });
const api = (instances = 1): ModelNode => ({ id: "api1", type: "api", params: M(instances) });
const worker = (id: string, instances = 1): ModelNode => ({ id, type: "worker", params: M(instances) });
const db: ModelNode = { id: "db1", type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } };
const ext = (params = {}): ModelNode => ({ id: "ext1", type: "external", params: { limit: 100, latencyMs: 200, monthlyUsd: 0, ...params } });
const queue: ModelNode = { id: "queue1", type: "queue", params: M() };
const topic: ModelNode = { id: "topic1", type: "topic", params: M() };
const e = (source: string, target: string, carries: Carries = "both", ratio = 1): Edge => ({ id: `${source}->${target}`, source, target, ratio, carries });
const model = (totalUsers: number, nodes: ModelNode[], edges: Edge[]): Model => ({ settings: { totalUsers, hopMs: 1, fastFailMs: 1 }, nodes, edges });
const kill = (m: Model, id: string): Model => ({ ...m, nodes: m.nodes.map((n) => (n.id === id ? ({ ...n, killed: true } as ModelNode) : n)) });

describe("D40d external service", () => {
  const direct = (users: number, params = {}) => model(users, [client(), api(2), db, ext(params)], [e("client1", "api1"), e("api1", "db1"), e("api1", "ext1", "writes")]);
  const queued = (workers: number) =>
    model(6000, [client(), api(2), db, queue, worker("worker1", workers), ext()], [e("client1", "api1"), e("api1", "db1"), e("api1", "queue1", "writes"), e("queue1", "worker1"), e("worker1", "ext1")]);

  it("3,000 users: 60 calls a second ⇒ 60%, 200 ms, no advice; writes wait for it", () => {
    const r = ok(analyze(direct(3000)));
    const n = r.nodes.ext1!;
    expect(n.offeredLoad).toBeCloseTo(0.6);
    expect(n.latency).toMatchObject({ meanMs: 200, p50Ms: 200, p95Ms: 200, percentileStatus: "stable", saturated: false });
    expect(n.recommendation).toBeUndefined();
    expect(r.warnings.map((w) => w.code)).not.toContain("EXTERNAL_OVER_LIMIT");
    // reads 1 + 5 ÷ 0.7 + 1 + 10 ÷ 0.7 = 23.43; writes + 1 + 200 ⇒ 224.43; 80 / 20 ⇒ 63.63
    expect(r.overall.latencyCombinedMs).toBeCloseTo(63.63, 2);
    expect(r.cost.monthlyUsd).toBe(400);
  });

  it("6,000 users: 120% ⇒ writes 83.33%, together 96.67%; it refuses 20 a second and still takes 200 ms", () => {
    const r = ok(analyze(direct(6000)));
    expect(r.nodes.ext1!.offeredLoad).toBeCloseTo(1.2);
    expect(r.overall.success.reads).toBeCloseTo(1);
    expect(r.overall.success.writes).toBeCloseTo(0.8333, 4);
    expect(r.overall.successCombined).toBeCloseTo(0.9667, 4);
    expect(r.nodes.ext1!.latency.meanMs).toBe(200);
    expect(r.overall.unreliable).toBe(false);
    expect(r.bottlenecks.current).toMatchObject({ nodeId: "ext1" });
    const w = r.warnings.find((x) => x.code === "EXTERNAL_OVER_LIMIT")!;
    expect(w.nodeIds).toEqual(["ext1"]);
    expect(w.message).toContain("refuses 20.0 calls/s");
  });

  it("behind a queue, one worker sets the pace: users 100%, backlog 20 a second, ext1 exactly full and no warning", () => {
    const r = ok(analyze(queued(1)));
    expect(r.overall.successCombined).toBeCloseTo(1);
    expect(r.nodes.worker1!.offeredLoad).toBeCloseTo(1.2);
    expect(r.nodes.ext1!.offeredLoad).toBeCloseTo(1);
    expect(r.warnings.map((w) => w.code)).toEqual(["QUEUE_BACKLOG"]);
  });

  it("behind a queue with two workers: no backlog, 120% and the warning, users still 100%", () => {
    const r = ok(analyze(queued(2)));
    expect(r.overall.successCombined).toBeCloseTo(1);
    expect(r.nodes.ext1!.offeredLoad).toBeCloseTo(1.2);
    expect(r.warnings.map((w) => w.code)).toEqual(["EXTERNAL_OVER_LIMIT"]);
  });

  it("is always a single point of failure, costs its own price, and calls nothing", () => {
    const r = ok(analyze(direct(3000, { monthlyUsd: 50 })));
    expect(r.spofs.find((s) => s.nodeId === "ext1")).toEqual({ nodeId: "ext1", part: "node", affected: [{ clientId: "client1", class: "writes" }] });
    expect(r.nodes.ext1!.monthlyCostUsd).toBe(50);
    const down = ok(analyze(kill(direct(3000), "ext1")));
    expect(down.overall.success).toMatchObject({ reads: 1, writes: 0 });
    expect(down.nodes.ext1!.latency.percentileStatus).toBe("down");
    expect(codes(analyze(model(1000, [client(), ext(), api()], [e("client1", "ext1"), e("ext1", "api1")])))).toContain("EDGE_OUT_OF_STORE");
  });

  it("defaults to 100 a second, 200 ms, $0; a limit of 0 is refused", () => {
    const bare = (params: object) => ({ settings: { totalUsers: 600, hopMs: 1, fastFailMs: 1 }, nodes: [client(), { id: "ext1", type: "external", params }], edges: [e("client1", "ext1")] });
    const r = ok(analyze(bare({})));
    expect(r.nodes.ext1!.offeredLoad).toBeCloseTo(0.6);
    expect(r.nodes.ext1!.latency.meanMs).toBe(200);
    expect(r.cost.monthlyUsd).toBe(0);
    expect(codes(analyze(bare({ limit: 0 })))).toEqual(["INVALID_FIELD"]);
  });
});

describe("D40e pub/sub topic", () => {
  // 4,000 users ⇒ 400 a second, 80 of them writes.
  const nodes = [client(), api(2), db, topic, worker("email1"), worker("stock1"), worker("analytics1")];
  const edges = [e("client1", "api1"), e("api1", "db1"), e("api1", "topic1", "writes"), e("topic1", "email1"), e("topic1", "stock1"), e("topic1", "analytics1", "both", 0.2)];
  const m = model(4000, nodes, edges);

  it("every subscriber gets its own copy: 80%, 80% and a fifth of them, 16%", () => {
    const r = ok(analyze(m));
    expect(r.nodes.topic1!.offered.writes).toBeCloseTo(80);
    expect(r.nodes.email1!.offeredLoad).toBeCloseTo(0.8);
    expect(r.nodes.stock1!.offeredLoad).toBeCloseTo(0.8);
    expect(r.nodes.analytics1!.offeredLoad).toBeCloseTo(0.16);
    expect(r.overall.successCombined).toBeCloseTo(1);
    // The publisher waits only for the topic, never for a subscriber (50 ms of work each).
    expect(r.nodes.topic1!.latency.endToEndMs.writes).toBeCloseTo(5 / (1 - 0.008), 3);
  });

  it("a dead subscriber keeps its share as backlog; the others and the publisher don't notice", () => {
    const r = ok(analyze(kill(m, "stock1")));
    expect(r.edges["topic1->stock1"]!.traffic.writes).toBeCloseTo(80);
    expect(r.nodes.email1!.offeredLoad).toBeCloseTo(0.8);
    expect(r.overall.successCombined).toBeCloseTo(1);
    const w = r.warnings.filter((x) => x.code === "QUEUE_BACKLOG");
    expect(w.map((x) => x.nodeIds)).toEqual([["stock1"]]);
    expect(w[0]!.message).toContain("80.0 msg/s");
  });

  it("for contrast, a queue splits: 40 each, and email1 takes all 80 when stock1 stops", () => {
    const q = model(4000, [client(), api(2), db, queue, worker("email1"), worker("stock1")], [e("client1", "api1"), e("api1", "db1"), e("api1", "queue1", "writes"), e("queue1", "email1"), e("queue1", "stock1")]);
    expect(ok(analyze(q)).nodes.email1!.offered.writes).toBeCloseTo(40);
    expect(ok(analyze(kill(q, "stock1"))).nodes.email1!.offered.writes).toBeCloseTo(80);
  });

  it("a queue can subscribe; a full subscriber never fails the publisher", () => {
    const viaQueue = model(4000, [client(), api(2), db, topic, queue, worker("email1")], [e("client1", "api1"), e("api1", "db1"), e("api1", "topic1", "writes"), e("topic1", "queue1"), e("queue1", "email1")]);
    expect(ok(analyze(viaQueue)).nodes.email1!.offeredLoad).toBeCloseTo(0.8);
    const busy = ok(analyze({ ...m, settings: { ...m.settings, totalUsers: 6000 } }));
    expect(busy.nodes.email1!.offeredLoad).toBeCloseTo(1.2);
    expect(busy.overall.successCombined).toBeCloseTo(1);
  });

  it("no subscribers ⇒ a notice; a class none of them takes ⇒ an error", () => {
    expect(codes(analyze(model(100, [client(), topic], [e("client1", "topic1")])))).toEqual(["TOPIC_NO_SUBSCRIBERS"]);
    expect(codes(analyze(model(100, [client(), topic, worker("email1")], [e("client1", "topic1"), e("topic1", "email1", "writes")])))).toEqual(["TOPIC_ROUTING_INVALID"]);
  });
});

describe("D40g SQL sharding", () => {
  const sharded = (shards?: number, more = {}): ModelNode => ({ id: "db1", type: "sql", params: { size: "L", readReplicas: 0, replicationCost: 1, ...(shards && { shards }), ...more } });
  // Straight from the client, so nothing drops first.
  const run = (writes: number, reads: number, node: ModelNode) => ok(analyze(model((writes + reads) * 10, [client(reads / (writes + reads)), node], [e("client1", "db1")])));
  const params = (size: Size, readReplicas: number, shards?: number, replicationCost = 1) => ({ size, readReplicas, replicationCost, ...(shards && { shards }) });

  it("2,400 writes: one L is at 120% for $400, two shards at 60% for $800", () => {
    expect(run(2400, 0, sharded()).nodes.db1!.offeredLoad).toBeCloseTo(1.2);
    expect(run(2400, 0, sharded(1)).cost.monthlyUsd).toBe(400);
    const two = run(2400, 0, sharded(2));
    expect(two.nodes.db1!.offeredLoad).toBeCloseTo(0.6);
    expect(two.cost.monthlyUsd).toBe(800);
  });

  it("with replicas: primaries 1,600 ÷ 4,000 = 40%; replicas (2,000 + 1,600) ÷ (2 × 1 × 2,000) = 90%; $1,600", () => {
    const r = run(1600, 2000, sharded(2, { readReplicas: 1 }));
    expect(r.nodes.db1!.pools!.primary.offeredLoad).toBeCloseTo(0.4);
    expect(r.nodes.db1!.pools!.replicas!.offeredLoad).toBeCloseTo(0.9);
    expect(r.cost.monthlyUsd).toBe(1600);
  });

  it("stopping the primary stops every shard's; with failover each shard promotes its replica", () => {
    const at = (more: object) => ok(analyze(model(10_000, [client(0), { ...sharded(2, more), primaryKilled: true } as ModelNode], [e("client1", "db1")])));
    expect(at({ readReplicas: 1 }).overall.successCombined).toBe(0);
    expect(at({ readReplicas: 1, failover: true }).nodes.db1!.offeredLoad).toBeCloseTo(0.25); // 1,000 ÷ (2 × 2,000)
  });

  it("1,600 writes and 400 reads on one L ⇒ 2 shards, no replicas, +$400", () => {
    expect(sqlRecommendation(400, 1600, params("L", 0), 0.7)).toEqual({ kind: "sql", size: { current: "L", needed: "L" }, replicas: { current: 0, needed: 0 }, shards: { current: 1, needed: 2 }, monthlyCostDeltaUsd: 400 });
  });

  it("1,600 writes and 6,400 reads ⇒ 2 shards with ⌈6,400 ÷ 1,200⌉ = 6 replicas each: $5,600", () => {
    expect(sqlRecommendation(6400, 1600, params("L", 0), 0.7)).toMatchObject({ replicas: { needed: 6 }, shards: { needed: 2 }, monthlyCostDeltaUsd: 5200 });
  });

  it("D21 runs first at the shards it has: 2 × S at 1,000 writes ⇒ 2 × M, and shards are never lowered", () => {
    // S: 1,000 > 0.7 × 1,000. M: 1,000 ≤ 0.7 × 2,000 ⇒ 2 × $200 − 2 × $100.
    const rec = sqlRecommendation(0, 1000, params("S", 0, 2), 0.7);
    expect(rec).toEqual({ kind: "sql", size: { current: "S", needed: "M" }, replicas: { current: 0, needed: 0 }, monthlyCostDeltaUsd: 200 });
    expect(sqlRecommendation(0, 100, params("L", 0, 5), 0.7)).toBeNull();
  });

  it("expensive replication can need more shards than the writes alone: cost 3 ⇒ 4 shards", () => {
    // n = 2, 3: replication 4,800 ≥ 0.7 × n × 2,000 (2,800; 4,200). n = 4: ⌈6,400 ÷ (5,600 − 4,800)⌉ = 8.
    expect(sqlRecommendation(6400, 1600, params("L", 0, 1, 3), 0.7)).toMatchObject({ replicas: { needed: 8 }, shards: { needed: 4 } });
  });

  it("past 100 shards there is no fix, never an endless search", () => {
    // 0.7 × 100 × 2,000 = 140,000.
    expect(sqlRecommendation(0, 140_001, params("L", 0), 0.7)).toEqual({ kind: "sql", size: { current: "L", needed: null }, replicas: { current: 0, needed: null }, monthlyCostDeltaUsd: null });
  });

  it("shards must be a whole number from 1 to 100", () => {
    for (const bad of [0, 1.5, 101]) expect(codes(analyze(model(100, [client(), { ...sharded(), params: { size: "L", readReplicas: 0, replicationCost: 1, shards: bad } } as ModelNode], [e("client1", "db1")]))), String(bad)).toEqual(["INVALID_FIELD"]);
  });
});

describe("D40f rate limiter", () => {
  const limiter = (limit: number, killed = false): ModelNode => ({ id: "limiter1", type: "limiter", params: { limit, latencyMs: 1, monthlyUsd: 20 }, ...(killed && { killed }) });
  const mono = (limit: number, users = 6000) => model(users, [client(), limiter(limit), api(), db], [e("client1", "limiter1"), e("limiter1", "api1"), e("api1", "db1")]);

  it("without one: 83.33% succeed, api1 120%, no throttled figure at all", () => {
    const r = ok(analyze(model(6000, [client(), api(), db], [e("client1", "api1"), e("api1", "db1")])));
    expect(r.overall.successCombined).toBeCloseTo(0.8333, 4);
    expect(r.overall.unreliable).toBe(true);
    expect("throttled" in r.overall).toBe(false);
  });

  it("limit 450: 75% succeed, 25% throttled, none fail; api1 90%, db1 45%, 54.64 ms, $320", () => {
    const r = ok(analyze(mono(450)));
    expect(r.overall.successCombined).toBeCloseTo(0.75);
    expect(r.overall.throttledCombined).toBeCloseTo(0.25);
    expect(r.overall.throttled!.reads).toBeCloseTo(0.25);
    expect(r.overall.throttled!.writes).toBeCloseTo(0.25);
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(0.9);
    expect(r.nodes.db1!.offeredLoad).toBeCloseTo(0.45);
    expect(r.overall.unreliable).toBe(false);
    expect(r.overall.latencyCombinedMs).toBeCloseTo(54.64, 2); // 1 + 0.75 × 71.18 + 0.25 × 1
    expect(r.nodes.limiter1!.latency).toMatchObject({ meanMs: 1, saturated: false, percentileStatus: "stable" });
    expect(r.cost.monthlyUsd).toBe(320);
    expect(r.bottlenecks.current).toMatchObject({ nodeId: "api1" });
    expect(r.nodes.limiter1!.recommendation).toBeUndefined();
    expect(r.nodes.api1!.recommendation).toMatchObject({ needed: 2 }); // 450 ÷ 350
  });

  it("limit 550: 83.33% succeed, 8.33% throttled (50 of 600), so 8.33% fail; api1 110%", () => {
    const r = ok(analyze(mono(550)));
    expect(r.overall.successCombined).toBeCloseTo(0.8333, 4);
    expect(r.overall.throttledCombined).toBeCloseTo(0.0833, 4);
    expect(1 - r.overall.successCombined! - r.overall.throttledCombined!).toBeCloseTo(0.0833, 4);
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(1.1);
    expect(r.overall.unreliable).toBe(true);
    expect(r.cost.monthlyUsd).toBe(320);
  });

  it("limit 300: api1 is sized for what gets through: 300 ÷ 350 ⇒ 1, nothing to change", () => {
    expect(ok(analyze(mono(300))).nodes.api1!.recommendation).toBeUndefined();
  });

  it("stopped: everything fails and nothing is throttled; always a single point of failure", () => {
    const r = ok(analyze(kill(mono(450), "limiter1")));
    expect(r.overall).toMatchObject({ successCombined: 0, throttledCombined: 0 });
    expect(ok(analyze(mono(1000))).spofs.map((s) => s.nodeId)).toContain("limiter1");
  });

  it("a failure behind it is a failure: api1 down ⇒ 25% throttled, 75% fail", () => {
    const r = ok(analyze(kill(mono(450), "api1")));
    expect(r.overall.successCombined).toBe(0);
    expect(r.overall.throttledCombined).toBeCloseTo(0.25);
  });

  it("the same with a load balancer that has no live server, and a cache with nothing behind it", () => {
    const lb: ModelNode = { id: "lb1", type: "lb", params: M() };
    const viaLb = kill(model(6000, [client(), limiter(450), lb, api()], [e("client1", "limiter1"), e("limiter1", "lb1"), e("lb1", "api1")]), "api1");
    expect(ok(analyze(viaLb)).overall.throttledCombined).toBeCloseTo(0.25);
    const cache: ModelNode = { id: "cache1", type: "cache", params: { ...M(), hitRate: 0.5 } };
    const r = analyze(model(6000, [client(1), limiter(450), cache], [e("client1", "limiter1"), e("limiter1", "cache1")]));
    if (r.status === "invalid") throw new Error();
    expect(r.overall.successCombined).toBeCloseTo(0.375); // 0.75 × 0.5
    expect(r.overall.throttledCombined).toBeCloseTo(0.25);
  });

  it("behind a queue it holds work back, and no user is throttled", () => {
    const r = ok(analyze(model(6000, [client(0), queue, limiter(450), worker("worker1", 10)], [e("client1", "queue1"), e("queue1", "limiter1"), e("limiter1", "worker1")])));
    expect(r.overall).toMatchObject({ successCombined: 1, throttledCombined: 0 });
    expect(r.warnings.map((w) => w.code)).toEqual(["QUEUE_BACKLOG"]);
    expect(r.warnings[0]!.message).not.toContain("Add instances");
  });

  it("clients try throttled requests again: 100 a second, limit 50, 1 retry ⇒ 50% and 170.7 tries a second", () => {
    // Per try p = 50 ÷ (100 × (2 − p)) ⇒ p = 1 − √0.5 = 0.2929; tries 100 × (2 − p); success 1 − (√0.5)² = 0.5.
    const c = { ...client(0), params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0, retries: 1 } } as ModelNode;
    const r = ok(analyze(model(1000, [c, limiter(50)], [e("client1", "limiter1")])));
    expect(r.clients.client1!.attempts!.writes).toBeCloseTo(170.71, 2);
    expect(r.overall.successCombined).toBeCloseTo(0.5);
    expect(r.overall.throttledCombined).toBeCloseTo(0.5);
  });

  it("no users ⇒ null, like every other share; a limit of 0 is refused", () => {
    expect(ok(analyze(mono(450, 0))).overall).toMatchObject({ successCombined: null, throttledCombined: null });
    expect(codes(analyze(mono(0)))).toEqual(["INVALID_FIELD"]);
  });
});
