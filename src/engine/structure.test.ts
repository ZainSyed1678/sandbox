import { describe, expect, it } from "vitest";
import { validateSchema } from "./schema";
import { validateStructure } from "./structure";

const node = {
  client: (id: string, userShare = 1) => ({ id, type: "client", params: { userShare, requestsPerUserPerMin: 6, readRatio: 0.8 } }),
  api: (id: string) => ({ id, type: "api", params: { instances: 1, size: "M" } }),
  sql: (id: string) => ({ id, type: "sql", params: { size: "M" } }),
};
const edge = (source: string, target: string, id = `${source}->${target}`, ratio: unknown = 1) => ({ id, source, target, ratio });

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
