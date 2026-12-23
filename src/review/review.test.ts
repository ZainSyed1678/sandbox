// D26: rule-based review. Each rule fires on one design and stays quiet on its near-miss.
import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { Carries, Edge, Model, ModelNode } from "../engine/types";
import { parseDocument } from "../store/document";
import { TEMPLATES } from "../templates";
import { review } from "./review";

const client = (id = "client1", readRatio = 0.8): ModelNode => ({ id, type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio } });
const M = { instances: 1, size: "M" as const };
const api = (id: string): ModelNode => ({ id, type: "api", params: M });
const lb = (id = "lb1"): ModelNode => ({ id, type: "lb", params: M });
const dns = (id = "dns1"): ModelNode => ({ id, type: "dns", params: {} });
const worker = (id = "worker1"): ModelNode => ({ id, type: "worker", params: M });
const queue = (id = "queue1"): ModelNode => ({ id, type: "queue", params: M });
const cache = (id = "cache1"): ModelNode => ({ id, type: "cache", params: { ...M, hitRate: 0.8 } });
const cdn = (id = "cdn1"): ModelNode => ({ id, type: "cdn", params: { ...M, hitRate: 0.9 } });
const sql = (id = "db1"): ModelNode => ({ id, type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } });
const nosql = (id = "nosql1"): ModelNode => ({ id, type: "nosql", params: M });
const search = (id = "search1"): ModelNode => ({ id, type: "search", params: M });
const storage = (id = "storage1"): ModelNode => ({ id, type: "objectStorage", params: M });
const edge = (source: string, target: string, carries: Carries = "both", ratio = 1): Edge => ({ id: `${source}->${target}`, source, target, ratio, carries });
const model = (nodes: ModelNode[], edges: Edge[]): Model => ({ settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 }, nodes, edges });
const rules = (m: Model) => review(m).map((f) => [f.rule, f.nodeIds]);

describe("D26 READ_HEAVY_NO_CACHE (suggestion)", () => {
  it("fires: 80% reads reach db1 through an API with no cache", () => {
    const f = review(model([client(), api("api1"), sql()], [edge("client1", "api1"), edge("api1", "db1")]));
    expect(f).toEqual([{
      rule: "READ_HEAVY_NO_CACHE",
      severity: "suggestion",
      nodeIds: ["client1", "db1"],
      title: "Reads reach the database with no cache",
      why: "client1 sends 80% reads, and they reach db1 with no cache on the way. A cache in front would answer most of them and take that load off the database.",
    }]);
  });
  it("lists every database reached, NoSQL included", () => {
    const m = model([client(), api("api1"), sql(), nosql()], [edge("client1", "api1"), edge("api1", "db1"), edge("api1", "nosql1")]);
    expect(rules(m)).toEqual([["READ_HEAVY_NO_CACHE", ["client1", "db1", "nosql1"]]]);
  });
  it("quiet: a cache on the path (inline, or cache-aside with writes direct)", () => {
    const inline = model([client(), api("api1"), cache(), sql()], [edge("client1", "api1"), edge("api1", "cache1"), edge("cache1", "db1")]);
    const aside = model([client(), api("api1"), cache(), sql()], [edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "db1", "reads"), edge("api1", "db1", "writes")]);
    expect(review(inline)).toEqual([]);
    expect(review(aside)).toEqual([]);
  });
  it("quiet: readRatio 0.79, an edge with ratio 0, a CDN path to object storage", () => {
    expect(review(model([client("client1", 0.79), api("api1"), sql()], [edge("client1", "api1"), edge("api1", "db1")]))).toEqual([]);
    expect(review(model([client(), api("api1"), sql()], [edge("client1", "api1"), edge("api1", "db1", "both", 0)]))).toEqual([]);
    expect(review(model([client(), storage()], [edge("client1", "storage1", "reads")]))).toEqual([]);
    expect(review(model([client(), cdn(), sql()], [edge("client1", "cdn1", "reads"), edge("cdn1", "db1", "reads")]))).toEqual([]);
  });
});

describe("D26 CLIENT_TO_DATABASE (warning)", () => {
  it("fires: a client wired straight to the database, and through DNS and an LB", () => {
    const direct = review(model([client("client1", 0.5), sql()], [edge("client1", "db1")]));
    expect(direct).toEqual([{
      rule: "CLIENT_TO_DATABASE",
      severity: "warning",
      nodeIds: ["client1", "db1"],
      title: "A client talks to the database directly",
      why: "client1 reaches db1 with no application server in between. Anyone with the client could read or change any data; put an API in front.",
    }]);
    const viaLb = model([client("client1", 0.5), dns(), lb(), sql()], [edge("client1", "dns1"), edge("dns1", "lb1"), edge("lb1", "db1")]);
    expect(rules(viaLb)).toEqual([["CLIENT_TO_DATABASE", ["client1", "db1"]]]);
  });
  it("quiet: an API in between; object storage straight from the client", () => {
    expect(review(model([client("client1", 0.5), api("api1"), sql()], [edge("client1", "api1"), edge("api1", "db1")]))).toEqual([]);
    expect(review(model([client("client1", 0.5), storage()], [edge("client1", "storage1")]))).toEqual([]);
  });
});

describe("D26 DNS_WITHOUT_LB (warning)", () => {
  it("fires: DNS splits across two API servers", () => {
    const f = review(model([client("client1", 0.5), dns(), api("api1"), api("api2")], [edge("client1", "dns1"), edge("dns1", "api1"), edge("dns1", "api2")]));
    expect(f).toEqual([{
      rule: "DNS_WITHOUT_LB",
      severity: "warning",
      nodeIds: ["api1", "api2", "dns1"],
      title: "DNS spreads traffic with no load balancer",
      why: "dns1 splits requests across api1 and api2 but never checks they are alive: if one fails, its share keeps failing. A load balancer would send that share to the servers still up.",
    }]);
  });
  it("quiet: one target; two LBs (two regions); a second target with ratio 0", () => {
    expect(review(model([client("client1", 0.5), dns(), api("api1")], [edge("client1", "dns1"), edge("dns1", "api1")]))).toEqual([]);
    expect(review(model([client("client1", 0.5), dns(), lb("lb1"), lb("lb2"), api("api1")], [edge("client1", "dns1"), edge("dns1", "lb1"), edge("dns1", "lb2"), edge("lb1", "api1"), edge("lb2", "api1")]))).toEqual([]);
    expect(review(model([client("client1", 0.5), dns(), api("api1"), api("api2")], [edge("client1", "dns1"), edge("dns1", "api1"), edge("dns1", "api2", "both", 0)]))).toEqual([]);
  });
});

describe("D26 WORKER_WITHOUT_QUEUE (suggestion)", () => {
  it("fires: an API calls the worker directly", () => {
    const f = review(model([client("client1", 0.5), api("api1"), worker()], [edge("client1", "api1"), edge("api1", "worker1")]));
    expect(f).toEqual([{
      rule: "WORKER_WITHOUT_QUEUE",
      severity: "suggestion",
      nodeIds: ["api1", "worker1"],
      title: "A worker is called directly",
      why: "api1 waits for worker1 to finish. Put a queue between them: the caller answers at once and worker1 catches up in the background.",
    }]);
  });
  it("quiet: fed only by a queue", () => {
    expect(review(model([client("client1", 0.5), api("api1"), queue(), worker()], [edge("client1", "api1"), edge("api1", "queue1"), edge("queue1", "worker1")]))).toEqual([]);
  });
});

describe("D26a ordering", () => {
  it("warnings first, then rule order, then node id", () => {
    const m = model(
      [client("client2"), client("client1", 0.5), dns(), api("api1"), api("api2"), worker(), sql()],
      [edge("client2", "api1"), edge("client1", "dns1"), edge("dns1", "api1"), edge("dns1", "api2"), edge("api1", "db1"), edge("api2", "worker1"), edge("client1", "db1", "writes")],
    );
    expect(rules(m)).toEqual([
      ["CLIENT_TO_DATABASE", ["client1", "db1"]],
      ["DNS_WITHOUT_LB", ["api1", "api2", "dns1"]],
      ["READ_HEAVY_NO_CACHE", ["client2", "db1"]],
      ["WORKER_WITHOUT_QUEUE", ["api2", "worker1"]],
    ]);
  });
});

describe("D26 on the templates (D25)", () => {
  const findings = (id: string) => {
    const parsed = parseDocument(JSON.stringify(TEMPLATES.find((t) => t.id === id)!.document));
    if (!parsed.ok) throw new Error("template did not parse");
    return rules(parsed.doc.model);
  };
  it("Monolith, 3-tier and Async: reads reach db1 with no cache; Read-heavy: nothing", () => {
    for (const id of ["monolith", "three-tier", "async"]) expect(findings(id), id).toEqual([["READ_HEAVY_NO_CACHE", ["client1", "db1"]]]);
    expect(findings("read-heavy")).toEqual([]);
  });
});

describe("D40c the search index in the review", () => {
  it("a client wired straight to it gets the warning, in its own words", () => {
    const [f] = review(model([client("client1", 1), search()], [edge("client1", "search1")]));
    expect(f).toMatchObject({ rule: "CLIENT_TO_DATABASE", nodeIds: ["client1", "search1"], title: "A client talks to the search index directly" });
    expect(f!.why).toMatch(/^client1 reaches search1 with no application server in between\./);
  });
  it("with a database too, the usual title covers both", () => {
    const [f] = review(model([client("client1", 0.5), sql(), search()], [edge("client1", "db1"), edge("client1", "search1")]));
    expect(f).toMatchObject({ nodeIds: ["client1", "db1", "search1"], title: "A client talks to the database directly" });
  });
  it("searches aren't told to use a cache: people type different things", () => {
    expect(review(model([client("client1", 1), api("api1"), search()], [edge("client1", "api1"), edge("api1", "search1")]))).toEqual([]);
  });
});

describe("D40d EXTERNAL_OVER_LIMIT (needs the results)", () => {
  const ext: ModelNode = { id: "ext1", type: "external", params: { limit: 10, latencyMs: 200, monthlyUsd: 0 } };
  const found = (m: Model) => review(m, analyze(m)).filter((f) => f.rule === "EXTERNAL_OVER_LIMIT");
  const calls = (carries: Carries, readRatio = 0.5) => ({ ...model([client("client1", readRatio), api("api1"), ext], [edge("client1", "api1"), edge("api1", "ext1", carries)]) });

  it("mostly reads ⇒ a cache; mostly writes ⇒ a queue", () => {
    expect(found(calls("reads"))).toMatchObject([{ severity: "warning", nodeIds: ["ext1"], title: "ext1 refuses calls over its limit" }]);
    expect(found(calls("reads"))[0]!.why).toContain("cache");
    expect(found(calls("writes"))[0]!.why).toContain("queue");
  });
  it("already behind a queue ⇒ fewer workers, not another queue", () => {
    const m = model([client("client1", 0), api("api1"), queue(), worker(), ext], [edge("client1", "api1"), edge("api1", "queue1"), edge("queue1", "worker1"), edge("worker1", "ext1")]);
    expect(found(m)[0]!.why).toMatch(/worker1.*fewer or smaller workers/);
  });
  it("quiet within the limit, and without results", () => {
    const m = calls("writes");
    expect(found({ ...m, settings: { ...m.settings, totalUsers: 100 } })).toEqual([]);
    expect(review(m).map((f) => f.rule)).not.toContain("EXTERNAL_OVER_LIMIT");
  });
});

describe("D40e a topic's subscribers", () => {
  it("a worker behind a topic isn't called directly", () => {
    const topic: ModelNode = { id: "topic1", type: "topic", params: M };
    const m = model([client("client1", 0), api("api1"), topic, worker()], [edge("client1", "api1"), edge("api1", "topic1"), edge("topic1", "worker1")]);
    expect(rules(m)).toEqual([]);
  });
});

describe("D40f a limiter is no application server", () => {
  it("a database behind only a limiter is still open to clients", () => {
    const limiter: ModelNode = { id: "limiter1", type: "limiter", params: { limit: 1000, latencyMs: 1, monthlyUsd: 20 } };
    const db: ModelNode = { id: "db1", type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } };
    expect(rules(model([client("client1", 0.5), limiter, db], [edge("client1", "limiter1"), edge("limiter1", "db1")]))).toEqual([["CLIENT_TO_DATABASE", ["client1", "db1"]]]);
  });
});
