import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { ModelNode } from "../engine/types";
import { createDesignStore, toModel } from "./design";

const at = { x: 0, y: 0 };

describe("design store: adding nodes", () => {
  it("ids are a short prefix + the lowest free number", () => {
    const s = createDesignStore();
    expect(s.getState().addNode("api", at)).toBe("api1");
    expect(s.getState().addNode("api", at)).toBe("api2");
    expect(s.getState().addNode("sql", at)).toBe("db1");
    expect(s.getState().addNode("objectStorage", at)).toBe("storage1");
    expect(s.getState().addNode("search", at)).toBe("search1");
    expect(s.getState().addNode("topic", at)).toBe("topic1");
    expect(s.getState().addNode("limiter", at)).toBe("limiter1");
    expect(s.getState().nodes.at(-1)!.params).toEqual({ limit: 1000, latencyMs: 1, monthlyUsd: 20 });
    expect(s.getState().addNode("external", at)).toBe("ext1");
    expect(s.getState().nodes.at(-1)!.params).toEqual({ limit: 100, latencyMs: 200, monthlyUsd: 0 });
    s.getState().deleteNode("api1");
    expect(s.getState().addNode("api", at)).toBe("api1"); // reuses the gap
  });

  it("each type starts with sensible default parameters", () => {
    const s = createDesignStore();
    const params = (type: Parameters<ReturnType<typeof s.getState>["addNode"]>[0]) => {
      const id = s.getState().addNode(type, at)!;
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
    const id = s.getState().addNode("lb", { x: 40, y: 80 })!;
    expect(s.getState().positions[id]).toEqual({ x: 40, y: 80 });
    s.getState().moveNode(id, { x: 60, y: 100 });
    expect(s.getState().positions[id]).toEqual({ x: 60, y: 100 });
  });
});

describe("design store: edges", () => {
  it("connect adds ratio 1, carries both; refuses self-edges and duplicates", () => {
    const s = createDesignStore();
    const c = s.getState().addNode("client", at)!;
    const a = s.getState().addNode("api", at)!;
    expect(s.getState().connect(c, a)).toBe("client1->api1");
    expect(s.getState().edges).toEqual([{ id: "client1->api1", source: "client1", target: "api1", ratio: 1, carries: "both" }]);
    expect(s.getState().connect(c, a)).toBeNull();
    expect(s.getState().connect(a, a)).toBeNull();
    expect(s.getState().edges).toHaveLength(1);
  });

  it("an edge's ratio and carries can be edited", () => {
    const s = createDesignStore();
    const c = s.getState().addNode("client", at)!;
    const a = s.getState().addNode("api", at)!;
    const edge = s.getState().connect(c, a)!;
    s.getState().updateEdge(edge, { carries: "reads", ratio: 2 });
    expect(s.getState().edges[0]).toMatchObject({ carries: "reads", ratio: 2 });
  });
});

describe("design store: editing and deleting", () => {
  it("updateNode merges parameters and keeps the rest", () => {
    const s = createDesignStore();
    const id = s.getState().addNode("cache", at)!;
    s.getState().updateNode(id, { instances: 3 });
    expect(s.getState().nodes[0]!.params).toEqual({ instances: 3, size: "M", hitRate: 0.8 });
  });

  it("deleting a node removes its edges and clears the selection", () => {
    const s = createDesignStore();
    const c = s.getState().addNode("client", at)!;
    const a = s.getState().addNode("api", at)!;
    const d = s.getState().addNode("sql", at)!;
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
    const c = s.getState().addNode("client", at)!;
    const a = s.getState().addNode("api", at)!;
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
    const ids = (["client", "lb", "api", "sql"] as const).map((t) => s.getState().addNode(t, at)!);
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

/** client1 → lb1 → api1, api2 → db1 with a replica. */
function threeTier() {
  const s = createDesignStore();
  const g = s.getState;
  for (const t of ["client", "lb", "api", "api", "sql"] as const) g().addNode(t, at);
  g().connect("client1", "lb1");
  g().connect("lb1", "api1");
  g().connect("lb1", "api2");
  g().connect("api1", "db1");
  g().connect("api2", "db1");
  g().updateNode("db1", { readReplicas: 1 });
  return s;
}
type Flags = { killed?: boolean; primaryKilled?: boolean };
const node = (s: ReturnType<typeof createDesignStore>, id: string) => s.getState().nodes.find((n) => n.id === id)! as ModelNode & Flags;

describe("D24a: kill and restore", () => {
  it("kill sets the flag; restore removes it, leaving the model exactly as before", () => {
    const s = threeTier();
    const before = toModel(s.getState());
    s.getState().setKilled("api1", true);
    expect(node(s, "api1").killed).toBe(true);
    expect(node(s, "api1").params).toEqual({ instances: 1, size: "M" }); // configuration untouched
    s.getState().setKilled("api1", false);
    expect(toModel(s.getState())).toEqual(before);
    expect("killed" in node(s, "api1")).toBe(false);
  });

  it("the engine sees the kill: the LB reroutes to api2", () => {
    const s = threeTier();
    s.getState().setKilled("api1", true);
    const r = analyze(toModel(s.getState()));
    if (r.status === "invalid") throw new Error("invalid");
    expect(r.nodes.api1!.status).toBe("down");
    expect(r.edges["lb1->api1"]!.status).toEqual({ reads: "targetDown", writes: "targetDown" });
  });

  it("a SQL primary is killed on its own; restore removes the flag", () => {
    const s = threeTier();
    s.getState().setPrimaryKilled("db1", true);
    expect(node(s, "db1")).toMatchObject({ primaryKilled: true });
    expect("killed" in node(s, "db1")).toBe(false);
    s.getState().setPrimaryKilled("db1", false);
    expect("primaryKilled" in node(s, "db1")).toBe(false);
  });

  it("clients can't be killed and only SQL has a primary to kill", () => {
    const s = threeTier();
    const before = s.getState().nodes;
    s.getState().setKilled("client1", true);
    s.getState().setPrimaryKilled("api1", true);
    expect(s.getState().nodes).toBe(before);
  });

  it("Restore All clears every kill flag", () => {
    const s = threeTier();
    const before = toModel(s.getState());
    s.getState().setKilled("api1", true);
    s.getState().setKilled("lb1", true);
    s.getState().setPrimaryKilled("db1", true);
    s.getState().restoreAll();
    expect(toModel(s.getState())).toEqual(before);
  });
});

describe("D24b: read-only mode", () => {
  it("refuses every design edit", () => {
    const s = threeTier();
    s.getState().addNote(at);
    s.getState().setReadOnly(true);
    const { nodes, edges, positions, notes } = s.getState();
    const g = s.getState();
    expect(g.addNode("api", at)).toBeNull();
    g.moveNode("api1", { x: 99, y: 99 });
    g.updateNode("api1", { instances: 5 });
    g.deleteNode("api2");
    expect(g.connect("client1", "api1")).toBeNull();
    g.updateEdge("lb1->api1", { ratio: 3 });
    g.deleteEdge("lb1->api2");
    expect(g.addNote(at)).toBeNull();
    g.updateNote("note1", "changed");
    g.moveNote("note1", { x: 99, y: 99 });
    g.deleteNote("note1");
    expect(s.getState()).toMatchObject({ nodes, edges, positions, notes });
  });

  it("still allows users, kills, restores and selection", () => {
    const s = threeTier();
    s.getState().setReadOnly(true);
    s.getState().setUsers(6000);
    s.getState().setKilled("api1", true);
    s.getState().setPrimaryKilled("db1", true);
    s.getState().select({ kind: "node", id: "api1" });
    expect(s.getState().settings.totalUsers).toBe(6000);
    expect(node(s, "api1").killed).toBe(true);
    expect(node(s, "db1").primaryKilled).toBe(true);
    expect(s.getState().selected).toEqual({ kind: "node", id: "api1" });
    s.getState().restoreAll();
    expect(node(s, "api1").killed).toBeUndefined();
    s.getState().setReadOnly(false);
    expect(s.getState().addNode("api", at)).toBe("api3");
  });
});

describe("D24c: notes", () => {
  it("add, edit, move and delete; ids reuse the lowest free number", () => {
    const s = createDesignStore();
    expect(s.getState().addNote({ x: 20, y: 40 })).toBe("note1");
    expect(s.getState().addNote(at)).toBe("note2");
    s.getState().updateNote("note1", "The LB is the single entry point");
    s.getState().moveNote("note1", { x: 60, y: 80 });
    expect(s.getState().notes[0]).toEqual({ id: "note1", text: "The LB is the single entry point", x: 60, y: 80 });
    s.getState().deleteNote("note1");
    expect(s.getState().notes.map((n) => n.id)).toEqual(["note2"]);
    expect(s.getState().addNote(at)).toBe("note1");
  });

  it("notes stay out of the engine model", () => {
    const s = createDesignStore();
    s.getState().addNote(at);
    expect(Object.keys(toModel(s.getState()))).toEqual(["settings", "nodes", "edges"]);
  });

  it("New design clears notes and turns read-only off", () => {
    const s = createDesignStore();
    s.getState().addNote(at);
    s.getState().setReadOnly(true);
    s.getState().reset();
    expect(s.getState().notes).toEqual([]);
    expect(s.getState().readOnly).toBe(false);
  });
});

describe("assumptions (D40b)", () => {
  const withApi = () => {
    const s = createDesignStore();
    s.getState().addNode("api", at);
    return { s, params: () => s.getState().nodes[0]!.params };
  };

  it("saves only what differs from the default, and drops the key when nothing does", () => {
    const { s, params } = withApi();
    s.getState().setAssumption("api1", "workMs", 8);
    s.getState().setAssumption("api1", "pricePerUnit", 80);
    expect(params()).toEqual({ instances: 1, size: "M", assumptions: { workMs: 8, pricePerUnit: 80 } });
    s.getState().setAssumption("api1", "workMs", 4);
    expect(params()).toEqual({ instances: 1, size: "M", assumptions: { pricePerUnit: 80 } });
    s.getState().setAssumption("api1", "pricePerUnit", 50);
    expect(params()).toEqual({ instances: 1, size: "M" });
  });

  it("Reset puts every default back", () => {
    const { s, params } = withApi();
    s.getState().setAssumption("api1", "workMs", 8);
    s.getState().resetAssumptions("api1");
    expect(params()).toEqual({ instances: 1, size: "M" });
  });

  it("is a design edit: refused while read-only", () => {
    const { s, params } = withApi();
    s.getState().setReadOnly(true);
    s.getState().setAssumption("api1", "workMs", 8);
    expect(params()).toEqual({ instances: 1, size: "M" });
  });
});
