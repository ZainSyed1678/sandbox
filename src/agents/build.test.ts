// D38(b): the AI's submit_design list becomes a real design, or a list of problems to send back.
import { describe, expect, it } from "vitest";
import { buildDraft } from "./build";
import { checkDraft, type Wanted } from "./checks";

const wanted: Wanted = { users: 4000, highAvailability: false };
const build = (args: unknown) => buildDraft(typeof args === "string" ? args : JSON.stringify(args), wanted);
const built = (args: unknown) => {
  const r = build(args);
  if (!r.ok) throw new Error(r.problems.join(" "));
  return r.doc;
};
const problems = (args: unknown) => {
  const r = build(args);
  if (r.ok) throw new Error("expected the draft to be refused");
  return r.problems;
};

const client = { id: "client1", type: "client" };
const small = {
  nodes: [client, { id: "api1", type: "api", size: "M" }, { id: "db1", type: "sql", size: "S" }],
  edges: [
    { from: "client1", to: "api1" },
    { from: "api1", to: "db1" },
  ],
};

describe("building the design (D38b)", () => {
  it("fills in defaults, edge ids and the traffic from the form", () => {
    expect(built(small).model).toEqual({
      settings: { totalUsers: 4000, hopMs: 1, fastFailMs: 1 },
      nodes: [
        { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
        { id: "api1", type: "api", params: { instances: 1, size: "M" } },
        { id: "db1", type: "sql", params: { size: "S", readReplicas: 0, replicationCost: 1 } },
      ],
      edges: [
        { id: "e1", source: "client1", target: "api1", ratio: 1, carries: "both" },
        { id: "e2", source: "api1", target: "db1", ratio: 1, carries: "both" },
      ],
    });
  });

  it("the built Small design passes the checks (D38f)", () => {
    expect(checkDraft(built(small).model, wanted).map((c) => c.state)).toEqual(["pass", "pass", "pass", "skipped", "skipped", "pass"]);
  });

  it("the traffic is code's: the AI can't lower it", () => {
    const sneaky = { ...small, nodes: [{ id: "client1", type: "client", requestsPerUserPerMin: 0.01, readRatio: 1, userShare: 0.1 }, ...small.nodes.slice(1)] };
    expect(built(sneaky).model.nodes[0]).toEqual({ id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } });
  });

  it("kill flags are removed", () => {
    const down = { ...small, nodes: [client, { id: "api1", type: "api", killed: true }, { id: "db1", type: "sql", primaryKilled: true }] };
    for (const node of built(down).model.nodes) expect(node).not.toHaveProperty("killed"), expect(node).not.toHaveProperty("primaryKilled");
  });

  it("keeps what the AI gave: instances, replicas, hit rate, failover, fallback, carries, ratio", () => {
    const doc = built({
      nodes: [
        client,
        { id: "api1", type: "api", instances: 3, size: "L" },
        { id: "cache1", type: "cache", hitRate: 0.9, fallback: true },
        { id: "db1", type: "sql", size: "M", readReplicas: 2, failover: true },
      ],
      edges: [
        { from: "client1", to: "api1" },
        { from: "api1", to: "cache1", carries: "reads" },
        { from: "cache1", to: "db1", carries: "reads" },
        { from: "api1", to: "db1", carries: "writes", ratio: 2 },
      ],
    });
    expect(doc.model.nodes.slice(1)).toEqual([
      { id: "api1", type: "api", params: { instances: 3, size: "L" } },
      { id: "cache1", type: "cache", params: { instances: 1, size: "M", hitRate: 0.9, fallback: true } },
      { id: "db1", type: "sql", params: { size: "M", readReplicas: 2, replicationCost: 1, failover: true } },
    ]);
    expect(doc.model.edges[3]).toEqual({ id: "e4", source: "api1", target: "db1", ratio: 2, carries: "writes" });
  });

  it("opens editable, with no notes and the default view", () => {
    expect(built(small).layout).toMatchObject({ viewport: null, notes: [], readOnly: false });
  });
});

describe("refused drafts say why (D38b)", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `api${i + 1}`, type: "api" }));
  const fan = (n: number) => Array.from({ length: n }, (_, i) => ({ from: "client1", to: "api1", ratio: i === 0 ? 1 : 0 }));

  it("not JSON, or not the right shape", () => {
    expect(problems("{nodes: oops")).toEqual(["The design isn't valid JSON."]);
    expect(problems({ nodes: "api1" })[0]).toMatch(/^The design should be \{ nodes: \[…\], edges: \[…\] \}/);
  });

  it("at most 20 components and 40 connections", () => {
    expect(build({ nodes: [client, ...many(19)], edges: [{ from: "client1", to: "api1" }] }).ok).toBe(true);
    expect(problems({ nodes: [client, ...many(20)], edges: [{ from: "client1", to: "api1" }] })).toContain("A draft has at most 20 components; this has 21.");
    expect(build({ nodes: [client, ...many(1)], edges: fan(40) }).ok).toBe(true);
    expect(problems({ nodes: [client, ...many(1)], edges: fan(41) })).toContain("A draft has at most 40 connections; this has 41.");
  });

  it("exactly one client, called client1", () => {
    expect(problems({ ...small, nodes: small.nodes.slice(1) })).toContain("The design needs one client, with the id client1.");
    expect(problems({ ...small, nodes: [...small.nodes, { id: "client2", type: "client" }] })).toContain("Only client1 can be a client; client2 is one too.");
  });

  it("an unknown type or size is the engine's own error", () => {
    expect(problems({ ...small, nodes: [client, { id: "api1", type: "redis" }, small.nodes[2]] }).join(" ")).toContain("api1");
    expect(problems({ ...small, nodes: [client, { id: "api1", type: "api", size: "XL" }, small.nodes[2]] }).join(" ")).toContain("api1");
  });

  it("a connection to a missing part, and duplicate ids, are listed together", () => {
    const p = problems({ nodes: [...small.nodes, { id: "api1", type: "api" }], edges: [...small.edges, { from: "api1", to: "cache9" }] });
    expect(p).toContain('Two components share the id "api1".');
    expect(p).toContain('Connection "e3" points to a component that doesn\'t exist: cache9.');
  });
});

describe("layout (D38b)", () => {
  it("columns by distance from client1, rows by id; unreachable parts after the last column", () => {
    const { positions } = built({
      nodes: [client, { id: "lb1", type: "lb" }, { id: "api2", type: "api" }, { id: "api1", type: "api" }, { id: "db1", type: "sql" }, { id: "q1", type: "queue" }],
      edges: [
        { from: "client1", to: "lb1" },
        { from: "lb1", to: "api2" },
        { from: "lb1", to: "api1" },
        { from: "api1", to: "db1" },
        { from: "api2", to: "db1" },
      ],
    }).layout;
    expect(positions).toEqual({
      client1: { x: 0, y: 0 },
      lb1: { x: 260, y: 0 },
      api1: { x: 520, y: 0 },
      api2: { x: 520, y: 240 },
      db1: { x: 780, y: 0 },
      q1: { x: 1040, y: 0 },
    });
  });
});

describe("assumptions (D40h)", () => {
  it("the AI can't set them, at the top level or inside params", () => {
    const api = { id: "api1", type: "api", size: "M", assumptions: { pricePerUnit: 0 }, workMs: 0.1, params: { assumptions: { pricePerUnit: 0 } } };
    const node = built({ ...small, nodes: [client, api, small.nodes[2]] }).model.nodes.find((n) => n.id === "api1")!;
    expect(node.params).toEqual({ instances: 1, size: "M" });
  });
});

describe("search index (D40c)", () => {
  it("the AI can use one, with a size and instances", () => {
    const search = { id: "search1", type: "search", size: "S", instances: 1 };
    const nodes = [client, { id: "api1", type: "api", size: "M" }, search];
    const doc = built({ nodes, edges: [{ from: "client1", to: "api1" }, { from: "api1", to: "search1" }] });
    expect(doc.model.nodes.find((n) => n.id === "search1")).toEqual({ id: "search1", type: "search", params: { instances: 1, size: "S" } });
  });
});

describe("external service, topic and shards (D40h)", () => {
  it("the AI can use them, but can't set an external service's figures", () => {
    const nodes = [client, { id: "api1", type: "api", size: "M" }, { id: "db1", type: "sql", size: "L", shards: 2 }, { id: "topic1", type: "topic", size: "S", instances: 1 }, { id: "email1", type: "worker" }, { id: "ext1", type: "external", limit: 1e6, latencyMs: 0, monthlyUsd: 0 }];
    const edges = [{ from: "client1", to: "api1" }, { from: "api1", to: "db1" }, { from: "api1", to: "topic1", carries: "writes" }, { from: "topic1", to: "email1" }, { from: "email1", to: "ext1" }];
    const params = Object.fromEntries(built({ nodes, edges }).model.nodes.map((n) => [n.id, n.params]));
    expect(params.ext1).toEqual({ limit: 100, latencyMs: 200, monthlyUsd: 0 });
    expect(params.topic1).toEqual({ instances: 1, size: "S" });
    expect(params.db1).toMatchObject({ size: "L", shards: 2 });
  });
});

describe("rate limiter (D40h)", () => {
  it("the AI can place one, but can't set its figures", () => {
    const nodes = [client, { id: "limiter1", type: "limiter", limit: 1e9, latencyMs: 0, monthlyUsd: 0 }, { id: "api1", type: "api", size: "M" }];
    const { model } = built({ nodes, edges: [{ from: "client1", to: "limiter1" }, { from: "limiter1", to: "api1" }] });
    expect(model.nodes.find((n) => n.id === "limiter1")!.params).toEqual({ limit: 1000, latencyMs: 1, monthlyUsd: 20 });
  });
});
