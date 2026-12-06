import { describe, expect, it } from "vitest";
import { lintWarnings } from "./warnings";
import type { Carries, Edge, Model, ModelNode } from "./types";

const client: ModelNode = { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const api: ModelNode = { id: "api", type: "api", params: { instances: 1, size: "M" } };
const cache: ModelNode = { id: "cache", type: "cache", params: { instances: 1, size: "M", hitRate: 0.9 } };
const db: ModelNode = { id: "db", type: "sql", params: { size: "M", readReplicas: 0, replicationCost: 1 } };
const e = (source: string, target: string, carries: Carries = "both"): Edge => ({ id: `${source}->${target}`, source, target, ratio: 1, carries });
const model = (edges: Edge[]): Model => ({ settings: { totalUsers: 1000, hopMs: 1, fastFailMs: 1 }, nodes: [client, api, cache, db], edges });

describe("D5 lintWarnings: double-counted reads", () => {
  it("reads go to the cache AND straight to the DB behind it ⇒ DOUBLE_COUNT_READS", () => {
    const w = lintWarnings(model([e("client", "api"), e("api", "cache"), e("cache", "db"), e("api", "db")]));
    expect(w).toMatchObject([
      { code: "DOUBLE_COUNT_READS", severity: "warning", nodeIds: ["api", "cache", "db"], edgeIds: ["api->db"] },
    ]);
    expect(w[0]!.message).toContain("carries: writes");
  });

  it("correct cache-aside (direct edge carries writes only) ⇒ no warning", () => {
    expect(lintWarnings(model([e("client", "api"), e("api", "cache", "reads"), e("cache", "db", "reads"), e("api", "db", "writes")]))).toEqual([]);
  });

  it("inline cache with no direct edge ⇒ no warning", () => {
    expect(lintWarnings(model([e("client", "api"), e("api", "cache"), e("cache", "db")]))).toEqual([]);
  });
});
