import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { SizedNode } from "../engine/figures";
import type { AnalysisResult, Edge, Model, ModelNode, Size } from "../engine/types";
import { configLine } from "./catalog";
import { afterFixes, assumptionSum, changedText, delta, downTime, droppedText, fixGroups, headline, latencyText, levelFor, levelOf, lost, outcomeShares, ms, num, pct, share, spofLines, usd, verdict, workedLines } from "./describe";

// Every client here sends 6 requests per user per minute, 80% reads: users ÷ 10 req/s.
const client: ModelNode = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const lb: ModelNode = { id: "lb1", type: "lb", params: { instances: 1, size: "M" } };
const api = (id: string, instances = 1, size: Size = "M"): ModelNode => ({ id, type: "api", params: { instances, size } });
const sql = (size: Size, readReplicas = 0): ModelNode => ({ id: "db1", type: "sql", params: { size, readReplicas, replicationCost: 1 } });
const edge = (source: string, target: string): Edge => ({ id: `${source}->${target}`, source, target, ratio: 1, carries: "both" });

function run(totalUsers: number, nodes: ModelNode[], edges: Edge[]): { model: Model; r: AnalysisResult } {
  const model: Model = { settings: { totalUsers, hopMs: 1, fastFailMs: 1 }, nodes, edges };
  const r = analyze(model);
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return { model, r };
}

/** client1 → lb1 (M, 10,000/s) → api1 (M, 500/s per instance) → db1. */
const threeTier = (users: number, db: ModelNode = sql("M")) =>
  run(users, [client, lb, api("api1"), db], [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "db1")]);
/** client1 → lb1 → api1 + api2 (1:1) → db1. */
const fanOut = (users: number, db: ModelNode) =>
  run(users, [client, lb, api("api1"), api("api2"), db], [
    edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "api2"), edge("api1", "db1"), edge("api2", "db1"),
  ]);

describe("formatting (display only; the engine never rounds)", () => {
  it("floors percentages so nothing rounds across the 70% or 100% lines", () => {
    expect(pct(0.69999)).toBe("69%");
    expect(pct(1.2)).toBe("120%");
    expect(pct(0.6)).toBe("60%");
    expect(pct(null)).toBe("no capacity");
    expect(share(5 / 6)).toBe("83%");
    expect(lost(1 / 6)).toBe("17%"); // matches 83% succeeding, not floor(16.7)
    expect(lost(0)).toBe("0%");
  });
  it("numbers, milliseconds, dollars and cost changes", () => {
    expect(num(12000)).toBe("12,000");
    expect(ms(4.31637)).toBe("4.3 ms");
    expect(ms(27)).toBe("27 ms");
    expect(usd(830)).toBe("$830");
    expect(delta(100)).toBe("+$100/mo");
    expect(delta(-40)).toBe("−$40/mo");
    expect(delta(null)).toBe("no fix modelled");
  });
});

describe("undersized 3-tier: 6,000 users ⇒ 600 req/s into one medium API server", () => {
  const { model, r } = threeTier(6000);

  it("colours by load: api1 120% hot, lb1 6% and db1 50% fine", () => {
    expect(levelOf(r.nodes.api1!)).toBe("hot");
    expect(levelOf(r.nodes.lb1!)).toBe("ok");
    expect(levelOf(r.nodes.db1!)).toBe("ok");
  });

  it("verdict: 600 ÷ 500 = 120%, 100 dropped, 5/6 succeed (shown 83%, so 17% fail)", () => {
    expect(verdict(model, r)).toEqual({
      sentence: "api1 gets 600 req/s but can handle 500, so 17% of requests fail.",
      working: ["600 ÷ 500 = 120%", "600 − 500 = 100 req/s dropped", "600 req/s sent → 83% succeed"],
    });
  });

  it("worked lines: api1 drops, db1 gets the 500 api1 accepted out of 1,000", () => {
    expect(workedLines(model, r, "api1")).toEqual(["600 ÷ 500 = 120%", "→ 100 req/s dropped"]);
    expect(workedLines(model, r, "db1")).toEqual(["500 ÷ 1,000 = 50%"]);
    expect(workedLines(model, r, "client1")).toEqual(["6,000 users → 600 req/s"]);
  });

  it("fix: round up (600 ÷ (500 × 0.7)) = 2 instances, +$100; db1 at 60% potential needs nothing", () => {
    expect(fixGroups(model, r)).toEqual([{ ids: ["api1"], label: "api1: 2 instances", why: "round up (600 ÷ 350) = 2", deltaUsd: 100 }]);
  });

  it("single points of failure in id order: api1, db1 primary, lb1", () => {
    expect(spofLines(model, r)).toEqual([
      { nodeId: "api1", label: "api1: single point of failure", why: "Runs as one copy; run two or more so one can fail. If it fails, reads and writes stop." },
      { nodeId: "db1", label: "db1 primary: single point of failure", why: "One primary takes every write, and no replica can take over. If it fails, reads and writes stop." },
      { nodeId: "lb1", label: "lb1: single point of failure", why: "Runs as one copy; run two or more so one can fail. If it fails, reads and writes stop." },
    ]);
  });

  it("latency is unbounded while api1 is saturated; cost $40 + $100 + $200", () => {
    expect(latencyText(r.overall)).toBe("unbounded");
  });
});

describe("verdict below and at the target", () => {
  it("4,000 users: api1 at 400 ÷ 500 = 80%, above the 70% target; fix round up (400 ÷ 350) = 2", () => {
    const { model, r } = threeTier(4000);
    expect(levelOf(r.nodes.api1!)).toBe("warm");
    expect(verdict(model, r)).toEqual({
      sentence: "Every request succeeds, but api1 runs at 80%, above the 70% target, so any more traffic makes waits grow fast.",
      working: ["400 ÷ 500 = 80%", "400 req/s sent → 100% succeed"],
    });
    expect(fixGroups(model, r)).toEqual([{ ids: ["api1"], label: "api1: 2 instances", why: "round up (400 ÷ 350) = 2", deltaUsd: 100 }]);
  });

  it("2,000 users: api1 at 40%, no fixes; latency 1/0.98 + 5/0.6 + 10/0.8 + 3 hops ≈ 24.85 ms", () => {
    const { model, r } = threeTier(2000);
    expect(verdict(model, r)).toEqual({
      sentence: "Every request succeeds. The busiest part, api1, runs at 40%, under the 70% target.",
      working: ["200 ÷ 500 = 40%", "200 req/s sent → 100% succeed"],
    });
    expect(fixGroups(model, r)).toEqual([]);
    expect(latencyText(r.overall)).toBe("25 ms");
  });

  it("no users: nothing to describe", () => {
    const { model, r } = threeTier(0);
    expect(verdict(model, r)).toEqual({ sentence: "No requests reach the design yet.", working: [] });
    expect(latencyText(r.overall)).toBe("n/a");
  });
});

describe("tied components share one sentence and one fix row", () => {
  it("12,000 users split 600 / 600 over two medium API servers: both at 120%", () => {
    const { model, r } = fanOut(12000, sql("L")); // db1 large: 1,200 potential ÷ 2,000 = 60%, no fix
    expect(verdict(model, r)).toEqual({
      sentence: "The two API servers get 600 req/s each but can handle 500, so 17% of requests fail.",
      working: ["600 ÷ 500 = 120% each", "600 − 500 = 100 req/s dropped each", "1,200 req/s sent → 83% succeed"],
    });
    expect(fixGroups(model, r)).toEqual([
      { ids: ["api1", "api2"], label: "api1–api2: 2 instances each", why: "round up (600 ÷ 350) = 2", deltaUsd: 200 },
    ]);
  });

  it("6,000 users: 300 ÷ 500 = 60% each, under the target", () => {
    const { model, r } = fanOut(6000, sql("L"));
    expect(verdict(model, r).sentence).toBe("Every request succeeds. The busiest parts, the two API servers, run at 60% each, under the 70% target.");
  });
});

describe("SQL pools", () => {
  // 600 req/s = 480 reads + 120 writes through api1 (2 × large, 30%) into db1 (medium, 1 replica).
  // Primary: 120 writes ÷ 1,000 = 12%. Replicas: 480 reads + 120 × 1 replication = 600 ÷ (1 × 1,000) = 60%.
  const { model, r } = run(6000, [client, api("api1", 2, "L"), sql("M", 1)], [edge("client1", "api1"), edge("api1", "db1")]);

  it("the replica pool is the busiest part", () => {
    expect(verdict(model, r)).toEqual({
      sentence: "Every request succeeds. The busiest part, db1's read replicas, run at 60%, under the 70% target.",
      working: ["primary 120 ÷ 1,000 = 12%", "replicas 600 ÷ (1 × 1,000) = 60%", "600 req/s sent → 100% succeed"],
    });
  });

  it("api1 can scale down: round up (600 ÷ 700) = 1 instance, −$200", () => {
    expect(fixGroups(model, r)).toEqual([{ ids: ["api1"], label: "api1: 1 instance", why: "round up (600 ÷ 700) = 1", deltaUsd: -200 }]);
  });
});

describe("killed components (D24a: now reachable from the panel)", () => {
  it("db1 primary killed, 1 replica, 4,000 users: writes fail, reads 320 ÷ (1 × 1,000) = 32% on the replica", () => {
    const { model, r } = threeTier(4000, { ...sql("M", 1), primaryKilled: true } as ModelNode);
    expect(workedLines(model, r, "db1")).toEqual(["primary: down, writes fail", "replicas 320 ÷ (1 × 1,000) = 32%"]);
  });
  it("the whole db1 killed: down, even with replicas", () => {
    const { model, r } = threeTier(4000, { ...sql("M", 1), killed: true } as ModelNode);
    expect(workedLines(model, r, "db1")).toEqual(["down: requests fail fast"]);
  });
});

describe("an overloaded worker behind a queue (D15b): backlog, not failure", () => {
  it("6,000 users: worker1 gets 120 msg/s, handles 100, backlog +20/s; every request succeeds", () => {
    const worker: ModelNode = { id: "worker1", type: "worker", params: { instances: 1, size: "M" } };
    const queue: ModelNode = { id: "queue1", type: "queue", params: { instances: 1, size: "M" } };
    const { model, r } = run(6000, [client, api("api1", 2), queue, worker, sql("M")], [
      edge("client1", "api1"), { ...edge("api1", "db1"), carries: "reads" }, { ...edge("api1", "queue1"), carries: "writes" }, edge("queue1", "worker1"), edge("worker1", "db1"),
    ]);
    expect(verdict(model, r)).toEqual({
      sentence: "Every request succeeds, but worker1 gets 120 msg/s and can handle 100, so its backlog grows by 20 msg/s.",
      working: ["120 ÷ 100 = 120%", "120 − 100 = 20 msg/s added to the backlog", "600 req/s sent → 100% succeed"],
    });
  });
});

describe("M19: a killed node's panel describes no traffic it doesn't get", () => {
  const killed = (n: ModelNode) => ({ ...n, killed: true }) as ModelNode;
  it("wired direct, 1,000 users: 80 + 20 arrive and all are dropped; each fails fast in fastFailMs = 1 ms (D4)", () => {
    const { model, r } = run(1000, [client, killed(api("api1"))], [edge("client1", "api1")]);
    expect(droppedText(r.nodes.api1!)).toBe("100%");
    expect(downTime(model, r, "api1")).toBe("fails fast: 1.0 ms");
  });
  it("behind an LB that routes around it: nothing arrives, so nothing is dropped", () => {
    const { model, r } = fanOut(1000, sql("M"));
    const k = run(1000, model.nodes.map((n) => (n.id === "api1" ? killed(n) : n)), model.edges);
    expect(k.r.nodes.api1!.offered).toEqual({ reads: 0, writes: 0 });
    expect(droppedText(k.r.nodes.api1!)).toBe("none arriving");
    expect(downTime(k.model, k.r, "api1")).toBe("fails fast: 1.0 ms");
  });
  it("running nodes and a SQL node with only its primary killed keep their real times", () => {
    const { model, r } = threeTier(1000);
    expect(droppedText(r.nodes.api1!)).toBe("0%");
    expect(downTime(model, r, "api1")).toBeNull();
    const p = threeTier(4000, { ...sql("M", 1), primaryKilled: true } as ModelNode);
    expect(downTime(p.model, p.r, "db1")).toBeNull();
  });
});

describe("D30 retries in the worked sums", () => {
  const retrying = (retries: number): ModelNode => ({ ...client, params: { ...client.params, retries } } as ModelNode);
  it("a retrying client shows its tries; api1 shows the load the tries make (Monolith, 6,000 users, D30c)", () => {
    const { model, r } = run(6000, [retrying(1), api("api1"), sql("M")], [edge("client1", "api1"), edge("api1", "db1")]);
    expect(workedLines(model, r, "client1")).toEqual(["6,000 users → 600 req/s", "1 retry → 845 tries/s"]);
    expect(workedLines(model, r, "api1")).toEqual(["845 ÷ 500 = 168%", "→ 345 req/s dropped"]);
    const two = run(6000, [retrying(2), api("api1"), sql("M")], [edge("client1", "api1"), edge("api1", "db1")]);
    expect(workedLines(two.model, two.r, "client1")).toEqual(["6,000 users → 600 req/s", "2 retries → 1,112 tries/s"]);
  });
  it("0 retries: no extra line", () => {
    const { model, r } = run(6000, [retrying(0), api("api1"), sql("M")], [edge("client1", "api1"), edge("api1", "db1")]);
    expect(workedLines(model, r, "client1")).toEqual(["6,000 users → 600 req/s"]);
  });
});

describe("D31 failover and fallback in the worked sums", () => {
  const failover = (R: number): ModelNode => ({ ...sql("M", R), primaryKilled: true, params: { size: "M", readReplicas: R, replicationCost: 1, failover: true } } as ModelNode);
  it("R = 1, primary down, 4,000 users: the promoted replica takes all 400 (40%)", () => {
    const { model, r } = threeTier(4000, failover(1));
    expect(workedLines(model, r, "db1")).toEqual(["primary down: a replica took over", "400 ÷ 1,000 = 40%"]);
    expect(downTime(model, r, "db1")).toBeNull();
  });
  it("R = 2: one replica left, so the sum divides by 1 × 1,000", () => {
    const { model, r } = threeTier(4000, failover(2));
    expect(workedLines(model, r, "db1")).toEqual(["primary down: a replica took over", "primary 80 ÷ 1,000 = 8%", "replicas 400 ÷ (1 × 1,000) = 40%"]);
  });
  it("a primary with replicas and failover off is a SPOF because failover is off", () => {
    const { model, r } = threeTier(4000, sql("M", 1));
    expect(spofLines(model, r).find((s) => s.nodeId === "db1")?.why).toBe("One primary takes every write, and failover is off. If it fails, writes stop.");
  });
  it("a dead cache with fallback passes its 320 reads on to the origin", () => {
    const cache: ModelNode = { id: "cache1", type: "cache", killed: true, params: { instances: 1, size: "M", hitRate: 0.8, fallback: true } } as ModelNode;
    const { model, r } = run(4000, [client, api("api1"), cache, sql("M")], [
      edge("client1", "api1"), { ...edge("api1", "cache1"), carries: "reads" }, { ...edge("cache1", "db1"), carries: "reads" }, { ...edge("api1", "db1"), carries: "writes" },
    ]);
    expect(workedLines(model, r, "cache1")).toEqual(["down: 320 req/s go straight to the origin"]);
    expect(droppedText(r.nodes.cache1!)).toBe("0%"); // it fails none of them: they go on
    expect(downTime(model, r, "cache1")).toBeNull();
  });
});

describe("the results graphs", () => {
  it("sums the verdict up in a few words", () => {
    expect(headline(threeTier(2000).r)).toBe("Every request succeeds"); // api1 200 ÷ 500 = 40%
    expect(headline(threeTier(4000).r)).toBe("Every request succeeds, but close to the limit"); // 400 ÷ 500 = 80%
    expect(headline(threeTier(6000).r)).toBe("17% of requests fail"); // 600 ÷ 500: 1 in 6 dropped
    expect(headline(threeTier(0).r)).toBe("No requests reach the design yet");
  });
  it("analyses the design again with the fixes applied", () => {
    const { model, r } = threeTier(6000);
    const after = afterFixes(model, r)!;
    expect(after.nodes.api1!.offeredLoad).toBeCloseTo(0.6, 9); // 600 ÷ (2 × 500)
    expect(after.nodes.db1!.offeredLoad).toBeCloseTo(0.6, 9); // 600 ÷ 1,000, now that api1 drops nothing
    expect(after.overall.successCombined).toBeCloseTo(1, 9);
  });
  it("has nothing to apply when no fix is recommended", () => {
    const { model, r } = threeTier(6000);
    expect(afterFixes(model, { ...r, nodes: Object.fromEntries(Object.entries(r.nodes).map(([id, n]) => { const { recommendation: _, ...rest } = n; return [id, rest]; })) })).toBeNull();
  });
});

describe("assumptions (D40b)", () => {
  const own = (node: ModelNode, assumptions: object) => ({ ...node, params: { ...node.params, assumptions } }) as ModelNode;

  const sum = (node: ModelNode) => assumptionSum(node as SizedNode);

  it("shows the capacity as a sum", () => {
    expect(sum(api("api1"))).toBe("2 cores × 1,000 ÷ 4 ms = 500 a second");
    expect(sum(api("api1", 3, "S"))).toBe("1 core × 1,000 ÷ 4 ms = 250 a second"); // each instance
    expect(sum(own(api("api1"), { workMs: 0.3 }))).toBe("2 cores × 1,000 ÷ 0.3 ms = 6,667 a second");
    expect(sum({ id: "cdn1", type: "cdn", params: { instances: 1, size: "L", hitRate: 0.9 } })).toBe("4 × 50,000 = 200,000 a second");
  });

  it("says what was changed, and from what", () => {
    expect(changedText(api("api1"))).toBeNull();
    expect(changedText(own(api("api1"), { workMs: 8, pricePerUnit: 80 }))).toBe("work per request 8 ms (default 4 ms), price per core $80 (default $50)");
    expect(changedText(own({ id: "queue1", type: "queue", params: { instances: 1, size: "M" } }, { limitPerUnit: 300 }))).toBe("limit per unit 300 a second (default 5,000 a second)");
  });

  it("the worked line under a card uses the changed capacity: 600 ÷ 250 = 240%", () => {
    const { model, r } = run(6000, [client, own(api("api1"), { workMs: 8 }), sql("M")], [edge("client1", "api1"), edge("api1", "db1")]);
    expect(workedLines(model, r, "api1")[0]).toBe("600 ÷ 250 = 240%");
    const slowDb = run(6000, [client, api("api1", 2), own(sql("M", 1), { workMs: 4 })], [edge("client1", "api1"), edge("api1", "db1")]);
    expect(workedLines(slowDb.model, slowDb.r, "db1")[0]).toBe("primary 120 ÷ 500 = 24%");
  });
});

describe("the new parts (D40d, e, g)", () => {
  const link = (source: string, target: string, carries: Edge["carries"], ratio = 1): Edge => ({ id: `${source}->${target}`, source, target, ratio, carries });
  const ext: ModelNode = { id: "ext1", type: "external", params: { limit: 100, latencyMs: 200, monthlyUsd: 0 } };
  const worker = (id: string, instances = 1): ModelNode => ({ id, type: "worker", params: { instances, size: "M" } });
  const queue: ModelNode = { id: "queue1", type: "queue", params: { instances: 1, size: "M" } };

  it("an external service refuses calls over its limit", () => {
    const { model, r } = run(6000, [client, api("api1", 2), sql("M"), ext], [edge("client1", "api1"), edge("api1", "db1"), link("api1", "ext1", "writes")]);
    expect(workedLines(model, r, "ext1")).toEqual(["120 ÷ 100 = 120%", "→ 20 calls/s refused"]);
    expect(verdict(model, r).sentence).toBe("ext1 gets 120 req/s but can handle 100, so 4% of requests fail.");
    expect(spofLines(model, r).find((s) => s.nodeId === "ext1")!.why).toBe("An outside service: you can't run a second copy. If it fails, writes stop.");
    expect(configLine(ext)).toBe("100/s · 200 ms");
  });

  it("refused calls behind a queue aren't called a backlog", () => {
    const { model, r } = run(6000, [client, api("api1", 2), sql("M"), queue, worker("worker1", 2), ext], [edge("client1", "api1"), edge("api1", "db1"), link("api1", "queue1", "writes"), edge("queue1", "worker1"), edge("worker1", "ext1")]);
    expect(headline(r)).toBe("Every request succeeds, but an external service refuses calls");
    expect(verdict(model, r).sentence).toBe("Every request succeeds, but ext1 gets 120 calls/s and allows 100, so it refuses 20 calls/s.");
  });

  it("shards are in the card, the sum, the fix and the design after it", () => {
    const writer: ModelNode = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0 } };
    const two: ModelNode = { id: "db1", type: "sql", params: { size: "L", readReplicas: 0, replicationCost: 1, shards: 2 } };
    expect(configLine(two)).toBe("2 shards × large");
    expect(configLine(sql("L", 3))).toBe("large + 3 replicas");
    const fixed = run(24000, [writer, two], [edge("client1", "db1")]);
    expect(workedLines(fixed.model, fixed.r, "db1")).toEqual(["2,400 ÷ (2 shards × 2,000) = 60%"]);
    const one = run(24000, [writer, sql("L")], [edge("client1", "db1")]);
    expect(fixGroups(one.model, one.r)[0]).toMatchObject({ label: "db1: 2 shards × large, no replicas", deltaUsd: 400 });
    expect(afterFixes(one.model, one.r)!.nodes.db1!.offeredLoad).toBeCloseTo(0.6);
  });

  it("sharded replicas: (2 shards × 1 × 2,000)", () => {
    const db: ModelNode = { id: "db1", type: "sql", params: { size: "L", readReplicas: 1, replicationCost: 1, shards: 2 } };
    const c: ModelNode = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.5 } };
    const { model, r } = run(20000, [c, db], [edge("client1", "db1")]);
    expect(workedLines(model, r, "db1")).toEqual(["primary 1,000 ÷ (2 shards × 2,000) = 25%", "replicas 2,000 ÷ (2 shards × 1 × 2,000) = 50%"]);
  });
});

describe("the rate limiter (D40f)", () => {
  const limiter = (limit: number): ModelNode => ({ id: "limiter1", type: "limiter", params: { limit, latencyMs: 1, monthlyUsd: 20 } });
  const at = (limit: number) => run(6000, [client, limiter(limit), api("api1"), sql("M")], [edge("client1", "limiter1"), edge("limiter1", "api1"), edge("api1", "db1")]);

  it("the three shares always add up to 100%", () => {
    expect(outcomeShares(at(450).r.overall)).toEqual({ succeed: "75%", throttled: "25%", fail: "0%" });
    expect(outcomeShares(at(550).r.overall)).toEqual({ succeed: "83%", throttled: "8%", fail: "9%" });
    expect(outcomeShares(at(5000).r.overall)).toEqual({ succeed: "83%", throttled: "0%", fail: "17%" });
  });

  it("turning people away isn't called a failure, and isn't called success", () => {
    const { model, r } = at(450);
    expect(headline(r)).toBe("25% of requests don't succeed");
    expect(verdict(model, r).sentence).toBe("75% of requests succeed, but api1 runs at 90%, above the 70% target, so any more traffic makes waits grow fast. limiter1 turns away 150 req/s.");
    expect(workedLines(model, r, "limiter1")).toEqual(["600 ÷ 450 = 133%", "→ 150 req/s turned away"]);
    expect(levelFor(model.nodes[1]!, r.nodes.limiter1!)).toBe("ok"); // over its limit is its job
    expect(configLine(limiter(1500))).toBe("1,500/s limit");
  });

  it("over capacity as well: only the server's share is a failure", () => {
    const { model, r } = at(550);
    expect(verdict(model, r).sentence).toBe("api1 gets 550 req/s but can handle 500, so 9% of requests fail. limiter1 turns away 50 req/s.");
  });
});
