// D38(u): code connects a cache with nothing behind it, and adds the second copies high availability needs. Figures hand-calculated there.
import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { Model } from "../engine/types";
import { trim } from "./budget";
import { checkDraft, type Wanted } from "./checks";
import { shrink } from "./shrink";
import { copies } from "./survives";
import { connect } from "./wiring";

const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const part = (id: string, type: string, instances: number, size: string, more = {}) => ({ id, type, params: { instances, size, ...more } });
const cache = (instances = 1, id = "cache1", type = "cache") => part(id, type, instances, "S", { hitRate: 0.8 });
const sql = (id: string, more = {}) => ({ id, type: "sql", params: { size: "S", readReplicas: 0, replicationCost: 1, ...more } });
const safe = { readReplicas: 1, failover: true };
const edge = (source: string, target: string, carries = "both") => ({ id: `${source}-${target}-${carries}`, source, target, ratio: 1, carries });
const design = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 3000, hopMs: 1, fastFailMs: 1 }, nodes: [client, ...nodes], edges }) as Model;
const links = (m: Model) => m.edges.map((e) => `${e.source} > ${e.target} ${e.carries}`).sort();
const states = (m: Model, w: Wanted) => Object.fromEntries(checkDraft(m, w).map((c) => [c.name, c.state]));

describe("connecting a cache with nothing behind it (D38u)", () => {
  const open = (toSql: object[]) => design([part("api1", "api", 1, "M"), cache(), sql("sql1")], [edge("client1", "api1"), edge("api1", "cache1", "reads"), ...toSql]);

  it("it gets the database, and the direct connection keeps the writes: 108 a second, $240", () => {
    const c = connect(open([edge("api1", "sql1")]));
    expect(c.steps).toEqual(["cache1: connected to sql1"]);
    expect(links(c.model)).toEqual(["api1 > cache1 reads", "api1 > sql1 writes", "cache1 > sql1 reads", "client1 > api1 both"]);
    const r = analyze(c.model);
    if (r.status !== "ok") throw new Error(r.status);
    expect(r.nodes.sql1!.offered.reads + r.nodes.sql1!.offered.writes).toBeCloseTo(108);
    expect(r.cost.monthlyUsd).toBe(240);
  });

  it("a separate connection for the direct reads goes", () => {
    const c = connect(open([edge("api1", "sql1", "writes"), edge("api1", "sql1", "reads")]));
    expect(links(c.model)).toEqual(["api1 > cache1 reads", "api1 > sql1 writes", "cache1 > sql1 reads", "client1 > api1 both"]);
  });

  it("the database comes before a search index, whatever their names", () => {
    const c = connect(design([part("api1", "api", 1, "M"), cache(), part("search1", "search", 1, "M"), sql("sql1")], [edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("api1", "search1"), edge("api1", "sql1")]));
    expect(c.steps).toEqual(["cache1: connected to sql1"]);
    expect(links(c.model)).toContain("api1 > search1 both");
  });

  it("a CDN gets the server its users also reach", () => {
    const c = connect(design([cache(1, "cdn1", "cdn"), part("api1", "api", 1, "M"), sql("sql1")], [edge("client1", "cdn1", "reads"), edge("client1", "api1"), edge("api1", "sql1")]));
    expect(c.steps).toEqual(["cdn1: connected to api1"]);
    expect(links(c.model)).toEqual(["api1 > sql1 both", "cdn1 > api1 reads", "client1 > api1 writes", "client1 > cdn1 reads"]);
  });

  it("never back to a part that calls it: that would be a loop", () => {
    const m = design([cache(1, "cdn1", "cdn"), part("api1", "api", 1, "M")], [edge("client1", "api1"), edge("client1", "cdn1", "reads"), edge("api1", "cdn1", "reads")]);
    expect(connect(m)).toEqual({ model: m, steps: [] });
  });

  it("with no store to connect, or nothing missing, the design is unchanged", () => {
    const none = design([part("api1", "api", 1, "M"), cache()], [edge("client1", "api1"), edge("api1", "cache1", "reads")]);
    expect(connect(none)).toEqual({ model: none, steps: [] });
    const whole = connect(open([edge("api1", "sql1")])).model;
    expect(connect(whole)).toEqual({ model: whole, steps: [] });
  });
});

describe("second copies for high availability (D38u)", () => {
  const ha = (more: Partial<Wanted> = {}): Wanted => ({ users: 4000, highAvailability: true, ...more });

  it("Highly available without its copies: lb1 gets one and db1 a replica with failover ⇒ $340", () => {
    const m = design(
      [part("lb1", "lb", 1, "S"), part("api1", "api", 1, "S"), part("api2", "api", 1, "S"), sql("db1")],
      [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "api2"), edge("api1", "db1"), edge("api2", "db1")],
    );
    const c = copies(m, ha());
    expect(c.steps).toEqual(["db1: 0 replicas → 1", "db1: failover on", "lb1: 1 instance → 2"]);
    expect(Object.values(states(c.model, ha({ budget: 340 })))).toEqual(Array(6).fill("pass"));
  });

  const one = design([part("api1", "api", 2, "S"), cache(), sql("sql1", safe)], [edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "sql1", "reads"), edge("api1", "sql1", "writes")]);
  it("one cache: a second ⇒ $380; on a $350 budget it is then taken out ⇒ $300", () => {
    const c = copies(one, ha());
    expect(c.steps).toEqual(["cache1: 1 instance → 2"]);
    expect(states(c.model, ha({ budget: 380 }))).toMatchObject({ noSpof: "pass", budget: "pass" });
    const t = trim(shrink(c.model, ha({ budget: 350 })).model, ha({ budget: 350 }));
    expect(t.steps).toEqual(["cache1: taken out"]);
    expect(checkDraft(t.model, ha({ budget: 300 })).find((x) => x.name === "budget")).toMatchObject({ state: "pass", detail: "It costs $300 a month." });
  });

  it("failover alone, when the replicas are already there", () => {
    const m = design([part("api1", "api", 2, "S"), sql("sql1", { readReplicas: 2 })], [edge("client1", "api1"), edge("api1", "sql1")]);
    expect(copies(m, ha()).steps).toEqual(["sql1: failover on"]);
  });

  it("DNS and an outside service can't be copied; a worker behind a queue needn't be", () => {
    const m = design(
      [{ id: "dns1", type: "dns", params: {} }, part("api1", "api", 2, "S"), sql("sql1", safe), { id: "ext1", type: "external", params: { limit: 1000, latencyMs: 200, monthlyUsd: 0 } }, part("queue1", "queue", 2, "S"), part("worker1", "worker", 1, "M")],
      [edge("client1", "dns1"), edge("dns1", "api1"), edge("api1", "sql1"), edge("api1", "ext1"), edge("api1", "queue1", "writes"), edge("queue1", "worker1")],
    );
    expect(copies(m, ha())).toEqual({ model: m, steps: [] });
  });

  it("not asked for: no copies", () => {
    expect(copies(one, { users: 4000, highAvailability: false })).toEqual({ model: one, steps: [] });
  });
});
