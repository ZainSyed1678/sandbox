// D38(v): code fixes two wrong connections, and an app must read its data. Figures hand-calculated in D38(v).
import { describe, expect, it } from "vitest";
import type { Model } from "../engine/types";
import { fitting } from "./budget";
import { checkDraft, type Wanted } from "./checks";
import { grow } from "./grow";
import { rewire } from "./rewire";

const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const part = (id: string, type: string, instances: number, size: string, more = {}) => ({ id, type, params: { instances, size, ...more } });
const cache = (type = "cache") => part(`${type}1`, type, 2, "S", { hitRate: 0.8 });
const sql = (size = "S", more = {}) => ({ id: "sql1", type: "sql", params: { size, readReplicas: 0, replicationCost: 1, ...more } });
const safe = { readReplicas: 1, failover: true };
const edge = (source: string, target: string, carries = "both", ratio = 1) => ({ id: `${source}-${target}-${carries}`, source, target, ratio, carries });
const design = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 1, hopMs: 1, fastFailMs: 1 }, nodes: [client, ...nodes], edges }) as Model;
const links = (m: Model) => m.edges.map((e) => `${e.source} > ${e.target} ${e.carries}`).sort();
const states = (m: Model, w: Wanted) => checkDraft(m, w).map((c) => c.state);
const works = (m: Model, users: number) => checkDraft(m, { users, highAvailability: false }).find((c) => c.name === "works")!;
const ha = (budget: number): Wanted => ({ users: 4000, highAvailability: true, budget });
const plain = (users: number): Wanted => ({ users, highAvailability: false });
const ALL = Array(6).fill("pass");

describe("a connection out of a data store (D38v)", () => {
  it("a database connected to itself loses that connection ⇒ $340", () => {
    const m = design([part("lb1", "lb", 2, "S"), part("api1", "api", 2, "S"), sql("S", safe)], [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "sql1"), edge("sql1", "sql1")]);
    const r = rewire(m, ha(340));
    expect(r.steps).toEqual(["sql1: connection to itself removed"]);
    expect(links(r.model)).toEqual(["api1 > sql1 both", "client1 > lb1 both", "lb1 > api1 both"]);
    expect(states(r.model, ha(340))).toEqual(ALL);
  });

  it("back to its caller: removed, nothing added", () => {
    const m = design([part("api1", "api", 1, "M"), sql()], [edge("client1", "api1"), edge("api1", "sql1"), edge("sql1", "api1", "reads")]);
    const r = rewire(m, plain(4000));
    expect(r.steps).toEqual(["sql1: connection to api1 removed"]);
    expect(links(r.model)).toEqual(["api1 > sql1 both", "client1 > api1 both"]);
  });

  it("a queue only the database fed: api1 calls it, and worker1 grows to 3 ⇒ $580", () => {
    const m = design(
      [part("api1", "api", 1, "L"), sql("M"), part("queue1", "queue", 1, "S"), part("worker1", "worker", 1, "S")],
      [edge("client1", "api1"), edge("api1", "sql1"), edge("sql1", "queue1", "writes"), edge("queue1", "worker1")],
    );
    const r = rewire(m, plain(6000));
    expect(r.steps).toEqual(["sql1: connection to queue1 removed", "api1: connected to queue1"]);
    const g = grow(r.model, plain(6000));
    expect(g.steps).toEqual(["worker1: 1 instance → 3"]);
    expect(states(g.model, { ...plain(6000), budget: 580 }).every((s) => s !== "fail")).toBe(true);
    expect(checkDraft(g.model, { ...plain(6000), budget: 580 }).find((c) => c.name === "budget")!.detail).toBe("It costs $580 a month.");
  });

  it("a part something else already reaches gets no second connection", () => {
    const m = design([part("api1", "api", 1, "M"), sql(), part("search1", "search", 1, "L")], [edge("client1", "api1"), edge("api1", "search1"), edge("api1", "sql1", "writes"), edge("search1", "sql1")]);
    expect(links(rewire(m, plain(3000)).model)).toEqual(["api1 > search1 both", "api1 > sql1 writes", "client1 > api1 both"]);
  });
});

describe("a load balancer with unlike targets (D38v)", () => {
  const nodes = [part("lb1", "lb", 2, "S"), part("api1", "api", 2, "S"), cache(), sql("S", safe)];
  const behind = [edge("cache1", "sql1", "reads"), edge("api1", "sql1", "writes")];

  it("a cache the API already uses: the connection just goes ⇒ $420", () => {
    const m = design(nodes, [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "cache1"), edge("api1", "cache1", "reads"), ...behind]);
    const r = rewire(m, ha(420));
    expect(r.steps).toEqual(["lb1: connection to cache1 removed"]);
    expect(states(r.model, ha(420))).toEqual(ALL);
  });

  it("reads to the cache and writes to the API: the API gets both and calls the cache ⇒ $420", () => {
    const m = design(nodes, [edge("client1", "lb1"), edge("lb1", "api1", "writes"), edge("lb1", "cache1", "reads"), ...behind]);
    const r = rewire(m, ha(420));
    expect(r.steps).toEqual(["lb1: connection to cache1 removed", "api1: connected to cache1"]);
    expect(links(r.model)).toEqual(["api1 > cache1 reads", "api1 > sql1 writes", "cache1 > sql1 reads", "client1 > lb1 both", "lb1 > api1 both"]);
    expect(states(r.model, ha(420))).toEqual(ALL);
  });

  it("file storage: the API calls it for both ⇒ $180", () => {
    const m = design([part("lb1", "lb", 2, "S"), part("api1", "api", 2, "S"), part("files1", "objectStorage", 2, "S")], [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "files1")]);
    const r = rewire(m, ha(180));
    expect(links(r.model)).toEqual(["api1 > files1 both", "client1 > lb1 both", "lb1 > api1 both"]);
    expect(states(r.model, ha(180))).toEqual(ALL);
  });

  const mixed = (type: string, back: object[] = []) => design([part("lb1", "lb", 2, "S"), part("api1", "api", 2, "S"), cache(type), sql("S", safe)], [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", `${type}1`, "reads"), edge("api1", "sql1"), ...back]);
  it("a CDN, or a cache that itself calls the API, is left for the model", () => {
    for (const m of [mixed("cdn", [edge("cdn1", "api1", "reads")]), mixed("cache", [edge("cache1", "api1", "reads")])]) expect(rewire(m, ha(999))).toEqual({ model: m, steps: [] });
  });

  it("high availability not asked, or nothing wrong: unchanged", () => {
    const m = mixed("cache", [edge("cache1", "sql1", "reads")]);
    expect(rewire(m, plain(4000))).toEqual({ model: m, steps: [] });
    const fine = design([part("api1", "api", 1, "M"), sql()], [edge("client1", "api1"), edge("api1", "sql1")]);
    expect(rewire(fine, ha(999))).toEqual({ model: fine, steps: [] });
  });
});

describe("an app must read its data (D38v)", () => {
  const shortener = (carries: string) => design([part("api1", "api", 1, "S"), sql()], [edge("client1", "api1"), edge("api1", "sql1", carries)]);

  it("a link shortener that only writes fails check 2; reading too, it passes at $150", () => {
    expect(works(shortener("writes"), 2000)).toMatchObject({ state: "fail", detail: "80% of requests are reads, but none of them reach sql1: let api1 read from it too." });
    expect(states(shortener("both"), { ...plain(2000), budget: 150 }).every((s) => s !== "fail")).toBe(true);
  });

  it("too small as well: both reasons are given", () => {
    // 600 a second on api1 at S (250): 41%.
    expect(works(shortener("writes"), 6000).detail).toBe("41% succeed at 6,000 users. 80% of requests are reads, but none of them reach sql1: let api1 read from it too.");
  });

  it("one store that is read is enough, also through a cache that answers every read", () => {
    const jobs = design([part("api1", "api", 1, "L"), part("search1", "search", 1, "L"), sql()], [edge("client1", "api1"), edge("api1", "search1"), edge("api1", "sql1", "writes")]);
    expect(works(jobs, 6000).state).toBe("pass");
    const hot = design([part("api1", "api", 1, "M"), part("cache1", "cache", 1, "S", { hitRate: 1 }), sql()], [edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "sql1", "reads"), edge("api1", "sql1", "writes")]);
    expect(works(hot, 4000).state).toBe("pass");
  });

  it("two stores, neither read: both are named", () => {
    const m = design([part("api1", "api", 1, "M"), sql(), part("search1", "search", 1, "L")], [edge("client1", "api1"), edge("api1", "sql1", "writes"), edge("api1", "search1", "writes")]);
    expect(works(m, 4000).detail).toBe("80% of requests are reads, but none of them reach search1 or sql1: let api1 read from the one that holds what users ask for.");
  });

  it("a worker reading behind a queue doesn't answer users", () => {
    const m = design([part("api1", "api", 1, "M"), part("queue1", "queue", 1, "S"), part("worker1", "worker", 2, "L"), sql()], [edge("client1", "api1"), edge("api1", "queue1"), edge("queue1", "worker1"), edge("worker1", "sql1")]);
    expect(works(m, 2000).detail).toContain("none of them reach sql1: let api1 read from it too.");
  });

  it("no store at all isn't judged", () => {
    expect(works(design([part("api1", "api", 1, "M")], [edge("client1", "api1")]), 4000).state).toBe("pass");
  });

  it("leaving out the only store that is read is never offered", () => {
    const m = design([part("api1", "api", 1, "M"), sql(), part("search1", "search", 1, "L")], [edge("client1", "api1"), edge("api1", "search1"), edge("api1", "sql1", "writes")]);
    expect(fitting(m, { ...plain(4000), budget: 430 }).join(" ")).not.toContain("without search1");
  });
});
