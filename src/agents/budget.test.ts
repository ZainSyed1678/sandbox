// D38(o, t): over budget, code takes out what the checks don't need, and the model is told what each part costs and what would fit.
import { describe, expect, it } from "vitest";
import type { Model } from "../engine/types";
import { parseDocument } from "../store/document";
import asyncDesign from "../templates/async.json";
import { budgetLines, fitting, partCosts, removable, trim } from "./budget";
import type { Wanted } from "./checks";

const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const part = (id: string, type: string, instances: number, size: string, more = {}) => ({ id, type, params: { instances, size, ...more } });
const sql = (id: string, size: string, readReplicas = 0) => ({ id, type: "sql", params: { size, readReplicas, replicationCost: 1 } });
const edge = (source: string, target: string, i: number, carries = "both") => ({ id: `e${i}`, source, target, ratio: 1, carries });
const design = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 }, nodes: [client, ...nodes], edges }) as Model;
const wanted = (users: number, more: Partial<Wanted> = {}): Wanted => ({ users, highAvailability: false, ...more });

/** D38(o) Forum: $260 against $250. */
const forum = design(
  [part("lb1", "lb", 1, "S"), part("api1", "api", 1, "M"), part("cache1", "cache", 1, "S", { hitRate: 0.8 }), sql("sql1", "S")],
  [edge("client1", "lb1", 1), edge("lb1", "api1", 2), edge("api1", "cache1", 3, "reads"), edge("cache1", "sql1", 4, "reads"), edge("api1", "sql1", 5, "writes")],
);
/** D38(o) Feed: the cache carries the database. */
const feed = design(
  [part("api1", "api", 2, "L"), part("cache1", "cache", 1, "S", { hitRate: 0.8 }), sql("db1", "M")],
  [edge("client1", "api1", 1), edge("api1", "cache1", 2, "reads"), edge("cache1", "db1", 3, "reads"), edge("api1", "db1", 4, "writes")],
);
const small = design([part("api1", "api", 1, "M"), sql("db1", "S")], [edge("client1", "api1", 1), edge("api1", "db1", 2)]);
const available = design(
  [part("lb1", "lb", 2, "S"), part("api1", "api", 1, "S"), part("api2", "api", 1, "S"), { ...sql("db1", "S", 1), params: { size: "S", readReplicas: 1, replicationCost: 1, failover: true } }],
  [edge("client1", "lb1", 1), edge("lb1", "api1", 2), edge("lb1", "api2", 3), edge("api1", "db1", 4), edge("api2", "db1", 5)],
);

describe("budget feedback (D38o)", () => {
  it("each part's monthly cost, by id", () => {
    expect(partCosts(forum)).toEqual([
      { id: "api1", usd: 100 },
      { id: "cache1", usd: 40 },
      { id: "lb1", usd: 20 },
      { id: "sql1", usd: 100 },
    ]);
  });

  it("Forum: lb1 and cache1 can each be taken out, saving $20 and $40", () => {
    expect(removable(forum, wanted(3000, { budget: 250 }))).toEqual([
      { id: "cache1", saves: 40 },
      { id: "lb1", saves: 20 },
    ]);
  });

  it("Feed: without the cache the database fails, so the cache isn't offered", () => {
    expect(removable(feed, wanted(20000))).toEqual([]);
  });

  it("Small: nothing can be taken out and nothing would fit, so only the costs are said", () => {
    expect(removable(small, wanted(4000, { budget: 100 }))).toEqual([]);
    expect(budgetLines(small, wanted(4000, { budget: 100 }))).toEqual(["Each part a month: api1 $100, db1 $100."]);
  });

  it("an lb with two targets is never offered", () => {
    expect(removable(available, wanted(4000)).map((r) => r.id)).not.toContain("lb1");
  });

  it("a queue is never offered", () => {
    const parsed = parseDocument(JSON.stringify(asyncDesign));
    if (!parsed.ok) throw new Error("the Async template doesn't load");
    expect(removable(parsed.doc.model, wanted(4000)).map((r) => r.id)).not.toContain("queue1");
  });
});

/** D38(t): figures hand-calculated there. */
describe("taking out what isn't needed (D38t)", () => {
  it("Forum at $250: cache1 saves the most and goes; $220 fits, so lb1 stays", () => {
    const t = trim(forum, wanted(3000, { budget: 250 }));
    expect(t.steps).toEqual(["cache1: taken out"]);
    expect(partCosts(t.model)).toEqual([{ id: "api1", usd: 100 }, { id: "lb1", usd: 20 }, { id: "sql1", usd: 100 }]);
    // Reads and writes now take the same way to sql1: one connection, not two on top of each other.
    expect(t.model.edges.filter((e) => e.target === "sql1").map((e) => [e.source, e.carries, e.ratio])).toEqual([["api1", "both", 1]]);
  });
  it("within the budget, or with none, nothing goes", () => {
    expect(trim(forum, wanted(3000, { budget: 260 }))).toEqual({ model: forum, steps: [] });
    expect(trim(forum, wanted(3000))).toEqual({ model: forum, steps: [] });
  });
  it("a design that doesn't work yet is left alone", () => {
    expect(trim(forum, wanted(9000, { budget: 100 })).steps).toEqual([]); // 900 a second on one api at M
  });
  it("a cache the database needs stays, over budget or not", () => {
    expect(trim(feed, wanted(20000, { budget: 100 })).steps).toEqual([]);
  });
});

describe("changes that would fit (D38t)", () => {
  const ha = (users: number, budget: number) => wanted(users, { budget, highAvailability: true });
  const haSql = (size: string) => ({ id: "sql1", type: "sql", params: { size, readReplicas: 1, replicationCost: 1, failover: true } });

  it("budget-docs: a CDN, $450", () => {
    // 240 misses + 600 writes = 840 a second behind it, on api1 and on sql1: 4 × S ($200), M ($200), cdn S ($50).
    // sql1 is read too since D38(v); before, only the 600 writes reached it, also an M.
    const docs = design([part("api1", "api", 12, "S"), sql("sql1", "M")], [edge("client1", "api1", 1), edge("api1", "sql1", 2)]);
    expect(fitting(docs, wanted(30000, { budget: 500 }))).toEqual(["This would fit the budget: a cdn in front of api1, $450 a month."]);
  });

  it("budget-ha-feed: a cache $880, or a CDN $500", () => {
    // Cache: 320 misses + 400 writes = 720 on sql1 ⇒ M. $400 + 80 + 400.
    // CDN: 160 misses + 400 writes = 560 ⇒ api1 2 × M. sql1 at S: its replica serves 500 of 560, so
    // 0.8 × (0.9 + 0.1 × 500/560) + 0.2 = 99.1% succeed. $200 + 100 + 200.
    const m = design([part("api1", "api", 2, "L"), haSql("L")], [edge("client1", "api1", 1), edge("api1", "sql1", 2)]);
    expect(fitting(m, ha(20000, 1000))).toEqual(["This would fit the budget: a cache in front of sql1, $880 a month; a cdn in front of api1, $500 a month."]);
  });

  it("budget-ha-booking: without the queue and its worker, $480, and only if they aren't needed", () => {
    const m = design(
      [part("api1", "api", 2, "M"), part("cache1", "cache", 2, "S", { hitRate: 0.8 }), haSql("S"), part("queue1", "queue", 2, "S"), part("worker1", "worker", 1, "L")],
      [edge("client1", "api1", 1), edge("api1", "cache1", 2, "reads"), edge("cache1", "sql1", 3, "reads"), edge("api1", "sql1", 4, "writes"), edge("api1", "queue1", 5, "writes"), edge("queue1", "worker1", 6)],
    );
    const lines = fitting(m, ha(8000, 700));
    expect(lines.at(-1)).toBe("This would fit too, but only if the description doesn't need what it leaves out: without queue1 and worker1, $480 a month.");
    // Leaving only the cache out would leave sql1's data unread, so it is never listed.
    expect(lines.join(" ")).not.toContain("without cache1,");
  });

  it("budget-ha-files: either store can go, never both", () => {
    const m = design([part("api1", "api", 2, "S"), haSql("S"), part("objectStorage1", "objectStorage", 2, "S")], [edge("client1", "api1", 1), edge("api1", "sql1", 2), edge("api1", "objectStorage1", 3)]);
    expect(fitting(m, ha(4000, 300)).at(-1)).toContain("without objectStorage1, $300 a month; without sql1, $140 a month.");
  });

  it("the only store is never left out, and nothing that still doesn't fit is listed", () => {
    expect(fitting(small, wanted(4000, { budget: 100 }))).toEqual([]);
  });
});
