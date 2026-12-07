import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import { createDesignStore, toModel } from "./design";

const at = { x: 0, y: 0 };

describe("design store: adding nodes", () => {
  it("ids are a short prefix + the lowest free number", () => {
    const s = createDesignStore();
    expect(s.getState().addNode("api", at)).toBe("api1");
    expect(s.getState().addNode("api", at)).toBe("api2");
    expect(s.getState().addNode("sql", at)).toBe("db1");
    expect(s.getState().addNode("objectStorage", at)).toBe("storage1");
    s.getState().deleteNode("api1");
    expect(s.getState().addNode("api", at)).toBe("api1"); // reuses the gap
  });

  it("each type starts with sensible default parameters", () => {
    const s = createDesignStore();
    const params = (type: Parameters<ReturnType<typeof s.getState>["addNode"]>[0]) => {
      const id = s.getState().addNode(type, at);
      return s.getState().nodes.find((n) => n.id === id)!.params;
    };
    expect(params("client")).toEqual({ userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 });
    expect(params("api")).toEqual({ instances: 1, size: "M" });
    expect(params("cache")).toEqual({ instances: 1, size: "M", hitRate: 0.8 });
    expect(params("cdn")).toEqual({ instances: 1, size: "M", hitRate: 0.9 });
    expect(params("sql")).toEqual({ size: "M", readReplicas: 0, replicationCost: 1 });
    expect(params("dns")).toEqual({});
  });

  it("remembers where each node was dropped, and moves it", () => {
    const s = createDesignStore();
    const id = s.getState().addNode("lb", { x: 40, y: 80 });
    expect(s.getState().positions[id]).toEqual({ x: 40, y: 80 });
    s.getState().moveNode(id, { x: 60, y: 100 });
    expect(s.getState().positions[id]).toEqual({ x: 60, y: 100 });
  });
});

describe("design store: edges", () => {
  it("connect adds ratio 1, carries both; refuses self-edges and duplicates", () => {
    const s = createDesignStore();
    const c = s.getState().addNode("client", at);
    const a = s.getState().addNode("api", at);
    expect(s.getState().connect(c, a)).toBe("client1->api1");
    expect(s.getState().edges).toEqual([{ id: "client1->api1", source: "client1", target: "api1", ratio: 1, carries: "both" }]);
    expect(s.getState().connect(c, a)).toBeNull();
    expect(s.getState().connect(a, a)).toBeNull();
    expect(s.getState().edges).toHaveLength(1);
  });

  it("an edge's ratio and carries can be edited", () => {
    const s = createDesignStore();
    const c = s.getState().addNode("client", at);
    const a = s.getState().addNode("api", at);
    const edge = s.getState().connect(c, a)!;
    s.getState().updateEdge(edge, { carries: "reads", ratio: 2 });
    expect(s.getState().edges[0]).toMatchObject({ carries: "reads", ratio: 2 });
  });
});

describe("design store: editing and deleting", () => {
  it("updateNode merges parameters and keeps the rest", () => {
    const s = createDesignStore();
    const id = s.getState().addNode("cache", at);
    s.getState().updateNode(id, { instances: 3 });
    expect(s.getState().nodes[0]!.params).toEqual({ instances: 3, size: "M", hitRate: 0.8 });
  });

  it("deleting a node removes its edges and clears the selection", () => {
    const s = createDesignStore();
    const c = s.getState().addNode("client", at);
    const a = s.getState().addNode("api", at);
    const d = s.getState().addNode("sql", at);
    s.getState().connect(c, a);
    s.getState().connect(a, d);
    s.getState().select({ kind: "node", id: a });
    s.getState().deleteNode(a);
    expect(s.getState().nodes.map((n) => n.id)).toEqual(["client1", "db1"]);
    expect(s.getState().edges).toEqual([]);
    expect(s.getState().positions[a]).toBeUndefined();
    expect(s.getState().selected).toBeNull();
  });

  it("deleting an edge leaves the nodes", () => {
    const s = createDesignStore();
    const c = s.getState().addNode("client", at);
    const a = s.getState().addNode("api", at);
    const edge = s.getState().connect(c, a)!;
    s.getState().select({ kind: "edge", id: edge });
    s.getState().deleteEdge(edge);
    expect(s.getState().edges).toEqual([]);
    expect(s.getState().nodes).toHaveLength(2);
    expect(s.getState().selected).toBeNull();
  });
});

describe("design store: toModel feeds the engine", () => {
  it("a drawn client → lb → api → db is a valid model: 10,000 users × 6 rpm = 1,000 req/s", () => {
    const s = createDesignStore();
    const ids = (["client", "lb", "api", "sql"] as const).map((t) => s.getState().addNode(t, at));
    for (let i = 0; i < ids.length - 1; i++) s.getState().connect(ids[i]!, ids[i + 1]!);
    const model = toModel(s.getState());
    expect(model.settings).toEqual({ totalUsers: 10_000, hopMs: 1, fastFailMs: 1 });
    const r = analyze(model);
    expect(r.status).toBe("ok");
    if (r.status === "invalid") return;
    expect(r.clients.client1!.demand.reads + r.clients.client1!.demand.writes).toBeCloseTo(1_000);
  });

  it("positions and selection stay out of the model", () => {
    const s = createDesignStore();
    s.getState().addNode("client", { x: 20, y: 20 });
    expect(Object.keys(toModel(s.getState()))).toEqual(["settings", "nodes", "edges"]);
  });
});
