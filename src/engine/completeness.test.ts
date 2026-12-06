import { describe, expect, it } from "vitest";
import { completenessNotices } from "./completeness";
import type { Edge, Model, ModelNode } from "./types";

const client = (id: string): ModelNode => ({ id, type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } });
const api = (id: string): ModelNode => ({ id, type: "api", params: { instances: 1, size: "M" } });
const cache = (id: string): ModelNode => ({ id, type: "cache", params: { instances: 1, size: "M", hitRate: 0.9 } });
const lb = (id: string): ModelNode => ({ id, type: "lb", params: { instances: 1, size: "M" } });
const dns = (id: string): ModelNode => ({ id, type: "dns", params: {} });
const queue = (id: string): ModelNode => ({ id, type: "queue", params: { instances: 1, size: "M" } });
const worker = (id: string): ModelNode => ({ id, type: "worker", params: { instances: 1, size: "M" } });
const sql = (id: string): ModelNode => ({ id, type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } });
const e = (source: string, target: string): Edge => ({ id: `${source}->${target}`, source, target, ratio: 1, carries: "both" });
const model = (nodes: ModelNode[], edges: Edge[] = []): Model => ({ settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 }, nodes, edges });

const codes = (m: Model) => completenessNotices(m).map((n) => n.code);

describe("D11 completenessNotices", () => {
  it("complete skeleton ⇒ no notices", () => {
    expect(codes(model([client("c"), api("api"), sql("db")], [e("c", "api"), e("api", "db")]))).toEqual([]);
  });

  it("empty canvas ⇒ EMPTY_CANVAS only", () => {
    expect(completenessNotices(model([]))).toMatchObject([{ code: "EMPTY_CANVAS", severity: "notice" }]);
  });

  it("nodes but no client ⇒ NO_CLIENTS (unreachable nodes not repeated)", () => {
    expect(codes(model([api("api"), sql("db")], [e("api", "db")]))).toEqual(["NO_CLIENTS"]);
  });

  it("client without outgoing edges ⇒ CLIENT_NOT_CONNECTED", () => {
    expect(completenessNotices(model([client("c")]))).toMatchObject([{ code: "CLIENT_NOT_CONNECTED", nodeIds: ["c"] }]);
  });

  it("nodes no client can reach ⇒ one UNREACHABLE_NODE listing them, ascending", () => {
    const m = model([client("c"), api("api"), sql("db"), sql("zz"), api("orphan")], [e("c", "api"), e("api", "db"), e("orphan", "zz")]);
    expect(completenessNotices(m)).toMatchObject([{ code: "UNREACHABLE_NODE", nodeIds: ["orphan", "zz"] }]);
  });

  it("reachability follows chains of any length", () => {
    const m = model([client("c"), api("a1"), api("a2"), api("a3"), sql("db")], [e("c", "a1"), e("a1", "a2"), e("a2", "a3"), e("a3", "db")]);
    expect(codes(m)).toEqual([]);
  });

  it("unconnected client plus stranded nodes ⇒ both notices", () => {
    expect(codes(model([client("c"), api("api")]))).toEqual(["CLIENT_NOT_CONNECTED", "UNREACHABLE_NODE"]);
  });

  it("LB with no outgoing edges ⇒ LB_NO_TARGETS (D13)", () => {
    expect(completenessNotices(model([client("c"), lb("lb")], [e("c", "lb")]))).toMatchObject([
      { code: "LB_NO_TARGETS", nodeIds: ["lb"] },
    ]);
  });

  it("D14: cache with no read route ⇒ CACHE_NO_ORIGIN", () => {
    expect(completenessNotices(model([client("c"), cache("cache")], [e("c", "cache")]))).toMatchObject([
      { code: "CACHE_NO_ORIGIN", nodeIds: ["cache"] },
    ]);
    const writesOnly: Edge = { ...e("cache", "db"), carries: "writes" };
    expect(codes(model([client("c"), cache("cache"), sql("db")], [e("c", "cache"), writesOnly]))).toEqual(["CACHE_NO_ORIGIN"]);
  });

  it("D14: cache with a miss edge ⇒ no notice", () => {
    expect(codes(model([client("c"), cache("cache"), sql("db")], [e("c", "cache"), e("cache", "db")]))).toEqual([]);
  });

  it("D15: queue with no consumers ⇒ QUEUE_NO_CONSUMERS", () => {
    expect(completenessNotices(model([client("c"), queue("q")], [e("c", "q")]))).toMatchObject([
      { code: "QUEUE_NO_CONSUMERS", severity: "notice", nodeIds: ["q"] },
    ]);
  });

  it("D15: queue with a consumer ⇒ no notice", () => {
    expect(codes(model([client("c"), queue("q"), worker("w")], [e("c", "q"), e("q", "w")]))).toEqual([]);
  });

  it("D17b: DNS with no targets ⇒ DNS_NO_TARGETS", () => {
    expect(completenessNotices(model([client("c"), dns("dns")], [e("c", "dns")]))).toMatchObject([
      { code: "DNS_NO_TARGETS", severity: "notice", nodeIds: ["dns"] },
    ]);
  });
});
