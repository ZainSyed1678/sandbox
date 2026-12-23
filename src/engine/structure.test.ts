import { describe, expect, it } from "vitest";
import { validateSchema } from "./schema";
import { validateStructure } from "./structure";

const node = {
  client: (id: string, userShare = 1, readRatio = 0.8) => ({ id, type: "client", params: { userShare, requestsPerUserPerMin: 6, readRatio } }),
  lb: (id: string) => ({ id, type: "lb", params: { instances: 1, size: "M" } }),
  queue: (id: string) => ({ id, type: "queue", params: { instances: 1, size: "M" } }),
  worker: (id: string) => ({ id, type: "worker", params: { instances: 1, size: "M" } }),
  api: (id: string) => ({ id, type: "api", params: { instances: 1, size: "M" } }),
  sql: (id: string) => ({ id, type: "sql", params: { size: "M" } }),
  dns: (id: string) => ({ id, type: "dns", params: {} }),
  nosql: (id: string) => ({ id, type: "nosql", params: { instances: 3, size: "M" } }),
};
const edge = (source: string, target: string, id = `${source}->${target}`, ratio: unknown = 1, carries = "both") => ({
  id,
  source,
  target,
  ratio,
  carries,
});

/** Runs stages 1–2 then stage 3, returning all errors. */
function errors(nodes: unknown[], edges: unknown[], totalUsers = 1000) {
  const schema = validateSchema({ settings: { totalUsers, hopMs: 1, fastFailMs: 1 }, nodes, edges });
  return [...schema.errors, ...validateStructure(schema)];
}
const codes = (nodes: unknown[], edges: unknown[], totalUsers?: number) => errors(nodes, edges, totalUsers).map((e) => e.code);

const skeletonNodes = () => [node.client("client"), node.api("api"), node.sql("db")];
const skeletonEdges = () => [edge("client", "api"), edge("api", "db")];

describe("D11 validateStructure (stage 3)", () => {
  it("valid skeleton ⇒ no errors", () => {
    expect(codes(skeletonNodes(), skeletonEdges())).toEqual([]);
  });

  it("duplicate node id ⇒ DUPLICATE_ID naming the node", () => {
    const errs = errors([...skeletonNodes(), node.api("api")], skeletonEdges());
    expect(errs).toMatchObject([{ code: "DUPLICATE_ID", nodeIds: ["api"], edgeIds: [] }]);
  });

  it("duplicate edge id ⇒ DUPLICATE_ID naming the edge", () => {
    const errs = errors(skeletonNodes(), [edge("client", "api", "e1"), edge("api", "db", "e1")]);
    expect(errs).toMatchObject([{ code: "DUPLICATE_ID", nodeIds: [], edgeIds: ["e1"] }]);
  });

  it("edge to a missing node ⇒ DANGLING_EDGE only (no cascading cycle or other errors)", () => {
    expect(errors(skeletonNodes(), [...skeletonEdges(), edge("api", "ghost")])).toMatchObject([
      { code: "DANGLING_EDGE", edgeIds: ["api->ghost"] },
    ]);
  });

  it("edge to a node that exists but failed schema ⇒ only the schema error, not DANGLING_EDGE", () => {
    const broken = { ...node.sql("db"), params: { size: "XL" } };
    expect(codes([node.client("client"), node.api("api"), broken], skeletonEdges())).toEqual(["INVALID_FIELD"]);
  });

  it("edge into a client ⇒ EDGE_INTO_CLIENT", () => {
    expect(codes([...skeletonNodes(), node.client("c2")], [...skeletonEdges(), edge("api", "c2")])).toEqual(["EDGE_INTO_CLIENT"]);
  });

  it("D40c: edge out of a search index ⇒ EDGE_OUT_OF_STORE", () => {
    const nodes = [node.client("client"), node.api("api"), { ...node.nosql("search1"), type: "search" }, node.api("api2")];
    expect(codes(nodes, [edge("client", "api"), edge("api", "search1"), edge("search1", "api2")])).toEqual(["EDGE_OUT_OF_STORE"]);
  });

  it("D17: edge out of a NoSQL store ⇒ EDGE_OUT_OF_STORE", () => {
    const nodes = [node.client("client"), node.api("api"), node.nosql("kv"), node.api("api2")];
    expect(codes(nodes, [edge("client", "api"), edge("api", "kv"), edge("kv", "api2")])).toEqual(["EDGE_OUT_OF_STORE"]);
  });

  it("edge out of a SQL DB ⇒ EDGE_OUT_OF_STORE", () => {
    expect(codes([...skeletonNodes(), node.api("api2")], [...skeletonEdges(), edge("db", "api2")])).toEqual(["EDGE_OUT_OF_STORE"]);
  });

  it("cycle ⇒ CYCLE highlighting only the loop", () => {
    const errs = errors(
      [node.client("client"), node.api("a1"), node.api("a2"), node.sql("db")],
      [edge("client", "a1"), edge("a1", "a2"), edge("a2", "a1"), edge("a2", "db")],
    );
    expect(errs).toMatchObject([{ code: "CYCLE", nodeIds: ["a1", "a2"], edgeIds: ["a1->a2", "a2->a1"] }]);
  });

  it("self-loop ⇒ CYCLE", () => {
    expect(errors(skeletonNodes(), [...skeletonEdges(), edge("api", "api")])).toMatchObject([
      { code: "CYCLE", nodeIds: ["api"], edgeIds: ["api->api"] },
    ]);
  });

  it("all client shares 0 while users > 0 ⇒ ALL_SHARES_ZERO naming the clients", () => {
    const nodes = [node.client("c1", 0), node.client("c2", 0), node.api("api"), node.sql("db")];
    const edges = [edge("c1", "api"), edge("c2", "api"), edge("api", "db")];
    expect(errors(nodes, edges)).toMatchObject([{ code: "ALL_SHARES_ZERO", nodeIds: ["c1", "c2"] }]);
    expect(codes(nodes, edges, 0)).toEqual([]); // zero users: nothing to split
  });

  it("collects every independent error across all stages", () => {
    const nodes = [...skeletonNodes(), node.api("api")]; // duplicate
    const edges = [edge("client", "api", "e1", -1), edge("api", "db", "e2"), edge("api", "ghost", "e3")];
    expect(codes(nodes, edges).sort()).toEqual(["DANGLING_EDGE", "DUPLICATE_ID", "INVALID_FIELD"]);
  });
});

describe("D13 LB routing validation (traffic-independent)", () => {
  const lbGraph = (readRatio: number, lbEdges: unknown[], totalUsers = 1000) =>
    errors([node.client("c", 1, readRatio), node.lb("lb"), node.api("a"), node.api("b")], [edge("c", "lb"), ...lbEdges], totalUsers);

  it("reads-only path: LB with only read carriers and read-only clients ⇒ valid", () => {
    expect(lbGraph(1, [edge("lb", "a", undefined, 1, "reads")])).toEqual([]);
  });

  it("writes can reach an LB with no write carrier ⇒ LB_ROUTING_INVALID, even at 0 users", () => {
    for (const users of [1000, 0]) {
      expect(lbGraph(0.8, [edge("lb", "a", undefined, 1, "reads")], users)).toMatchObject([
        { code: "LB_ROUTING_INVALID", nodeIds: ["lb"] },
      ]);
    }
  });

  it("all weights 0 for a reachable class ⇒ LB_ROUTING_INVALID", () => {
    expect(lbGraph(0.8, [edge("lb", "a", undefined, 0), edge("lb", "b", undefined, 0)]).map((e) => e.code)).toEqual([
      "LB_ROUTING_INVALID",
    ]);
  });

  it("writes filtered out upstream never reach the LB ⇒ read-only LB is valid", () => {
    const errs = errors(
      [node.client("c"), node.api("api"), node.lb("lb"), node.api("a"), node.sql("db")],
      [edge("c", "api"), edge("api", "lb", undefined, 1, "reads"), edge("api", "db", undefined, 1, "writes"), edge("lb", "a", undefined, 1, "reads")],
    );
    expect(errs).toEqual([]);
  });

  it("LB with no outgoing edges is not an error (it's an LB_NO_TARGETS notice)", () => {
    expect(lbGraph(0.8, [])).toEqual([]);
  });
});

describe("D15 queue routing validation (same rule as D13, own code)", () => {
  const queueGraph = (queueEdges: unknown[]) =>
    errors([node.client("c"), node.queue("q"), node.worker("w1"), node.worker("w2")], [edge("c", "q"), ...queueEdges]);

  it("writes reach a queue whose consumers carry only reads ⇒ QUEUE_ROUTING_INVALID", () => {
    expect(queueGraph([edge("q", "w1", undefined, 1, "reads")])).toMatchObject([
      { code: "QUEUE_ROUTING_INVALID", severity: "error", nodeIds: ["q"] },
    ]);
  });

  it("each class has a consumer ⇒ valid", () => {
    expect(queueGraph([edge("q", "w1", undefined, 1, "reads"), edge("q", "w2", undefined, 1, "writes")])).toEqual([]);
  });

  it("queue with no consumers is not an error (it's a QUEUE_NO_CONSUMERS notice)", () => {
    expect(queueGraph([])).toEqual([]);
  });
});

describe("D17b DNS routing validation (same rule as D13, own code)", () => {
  it("writes reach a DNS whose only target edge carries reads ⇒ DNS_ROUTING_INVALID", () => {
    expect(errors([node.client("c"), node.dns("dns"), node.lb("lb")], [edge("c", "dns"), edge("dns", "lb", undefined, 1, "reads")])).toMatchObject([
      { code: "DNS_ROUTING_INVALID", severity: "error", nodeIds: ["dns"] },
    ]);
  });

  it("DNS with no targets is not an error (it's a DNS_NO_TARGETS notice)", () => {
    expect(errors([node.client("c"), node.dns("dns")], [edge("c", "dns")])).toEqual([]);
  });
});
