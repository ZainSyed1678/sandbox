// D38(o): over budget, the model is told what each part costs and which parts the checks don't need.
import { describe, expect, it } from "vitest";
import type { Model } from "../engine/types";
import { parseDocument } from "../store/document";
import asyncDesign from "../templates/async.json";
import { budgetLines, partCosts, removable } from "./budget";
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
    expect(budgetLines(forum, wanted(3000, { budget: 250 }))).toEqual([
      "Each part a month: api1 $100, cache1 $40, lb1 $20, sql1 $100.",
      "Not needed by the checks (each on its own): cache1 (saves $40), lb1 (saves $20).",
    ]);
  });

  it("Feed: without the cache the database fails, so the cache isn't offered", () => {
    expect(removable(feed, wanted(20000))).toEqual([]);
  });

  it("Small: nothing can be taken out", () => {
    expect(budgetLines(small, wanted(4000, { budget: 100 }))[1]).toBe("Not needed by the checks (each on its own): none.");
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
