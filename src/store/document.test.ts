import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import { createDesignStore } from "./design";
import { parseDocument, toDocument } from "./document";

/** client1 → lb1 → api1 → db1, api1 at 2 instances, 6,000 users, panned and zoomed. */
function drawn() {
  const store = createDesignStore();
  const s = store.getState();
  s.addNode("client", { x: 0, y: 0 });
  s.addNode("lb", { x: 260, y: 0 });
  s.addNode("api", { x: 520, y: 0 });
  s.addNode("sql", { x: 780, y: 300 });
  s.connect("client1", "lb1");
  s.connect("lb1", "api1");
  s.connect("api1", "db1");
  s.updateNode("api1", { instances: 2 });
  store.setState((st) => ({ settings: { ...st.settings, totalUsers: 6000 } }));
  s.setViewport({ x: -40, y: 20, zoom: 0.8 });
  return store;
}

const codes = (r: ReturnType<typeof parseDocument>) => (r.ok ? [] : r.errors.map((e) => e.code).sort());
const doc = (model: unknown, layout: unknown = { positions: {}, viewport: null }) => JSON.stringify({ version: 1, model, layout });
const settings = { totalUsers: 1000, hopMs: 1, fastFailMs: 1 };
const api = (id: string) => ({ id, type: "api", params: { instances: 1, size: "M" } });
const edge = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1, carries: "both" });

describe("D23a: the saved document", () => {
  it("is version 1 with the model and the layout kept apart", () => {
    const d = toDocument(drawn().getState());
    expect(d.version).toBe(1);
    expect(Object.keys(d.model).sort()).toEqual(["edges", "nodes", "settings"]);
    expect(d.model.settings.totalUsers).toBe(6000);
    expect(d.layout).toEqual({
      positions: { client1: { x: 0, y: 0 }, lb1: { x: 260, y: 0 }, api1: { x: 520, y: 0 }, db1: { x: 780, y: 300 } },
      viewport: { x: -40, y: 20, zoom: 0.8 },
      notes: [],
      readOnly: false,
    });
  });

  it("round-trips through JSON and back into a store unchanged", () => {
    const before = toDocument(drawn().getState());
    const parsed = parseDocument(JSON.stringify(before));
    expect(parsed).toEqual({ ok: true, doc: before });

    const other = createDesignStore();
    if (parsed.ok) other.getState().load(parsed.doc);
    expect(toDocument(other.getState())).toEqual(before);
    expect(other.getState().selected).toBeNull();
  });
});

describe("D23b: rejected documents list every problem", () => {
  it("not JSON", () => {
    expect(codes(parseDocument("{ nope"))).toEqual(["NOT_JSON"]);
  });

  it("version missing, wrong, or not an object", () => {
    expect(codes(parseDocument(JSON.stringify({ version: 2, model: {}, layout: {} })))).toEqual(["UNSUPPORTED_VERSION"]);
    expect(codes(parseDocument(JSON.stringify({ model: {} })))).toEqual(["UNSUPPORTED_VERSION"]);
    expect(codes(parseDocument("[1, 2]"))).toEqual(["UNSUPPORTED_VERSION"]);
  });

  it("model missing", () => {
    expect(codes(parseDocument(JSON.stringify({ version: 1, layout: {} })))).toEqual(["INVALID_FIELD"]);
  });

  it("collects schema problems from every node and edge (D11 stages 1–2)", () => {
    const r = parseDocument(doc({
      settings,
      nodes: [
        { id: "db1", type: "sql", params: { size: "M", readReplicas: 1.5, replicationCost: 1 } }, // not an integer
        { id: "x1", type: "mainframe", params: {} }, // unknown type
        api("api1"),
      ],
      edges: [{ ...edge("api1", "db1"), ratio: -1 }], // negative weight
    }));
    expect(codes(r)).toEqual(["INVALID_FIELD", "INVALID_FIELD", "UNKNOWN_COMPONENT_TYPE"]);
  });

  it("duplicate ids and connections to missing components: the editor can't draw them", () => {
    const r = parseDocument(doc({ settings, nodes: [api("api1"), api("api1")], edges: [edge("api1", "ghost")] }));
    expect(codes(r)).toEqual(["DANGLING_EDGE", "DUPLICATE_ID"]);
  });

  it("a node that fails the schema doesn't also make its edges dangle", () => {
    const r = parseDocument(doc({ settings, nodes: [api("api1"), { ...api("api2"), params: { instances: 0, size: "M" } }], edges: [edge("api1", "api2")] }));
    expect(codes(r)).toEqual(["INVALID_FIELD"]);
  });
});

describe("D23b–c: what loads", () => {
  it("a loop loads; analysis then reports it", () => {
    const r = parseDocument(doc({ settings, nodes: [api("api1"), api("api2")], edges: [edge("api1", "api2"), edge("api2", "api1")] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const result = analyze(r.doc.model);
    expect(result.status === "invalid" && result.errors.map((e) => e.code)).toEqual(["CYCLE"]);
  });

  it("unknown keys are stripped and schema defaults apply", () => {
    const r = parseDocument(doc({
      settings: { ...settings, theme: "dark" },
      nodes: [{ ...api("api1"), colour: "red" }, api("api2")],
      edges: [{ id: "e", source: "api1", target: "api2", ratio: 1 }], // carries omitted
    }));
    expect(r.ok && r.doc.model.settings).toEqual(settings);
    expect(r.ok && r.doc.model.nodes[0]).toEqual(api("api1"));
    expect(r.ok && r.doc.model.edges[0]!.carries).toBe("both");
  });

  it("nodes without a usable position go in a row 240px below the lowest card; stray positions are dropped", () => {
    const r = parseDocument(doc(
      { settings, nodes: [api("api1"), api("api2"), api("api3")], edges: [] },
      { positions: { api1: { x: 100, y: 300 }, api3: { x: "left", y: 0 }, ghost: { x: 0, y: 0 } }, viewport: null },
    ));
    expect(r.ok && r.doc.layout.positions).toEqual({ api1: { x: 100, y: 300 }, api2: { x: 0, y: 540 }, api3: { x: 260, y: 540 } });
  });

  it("a missing or malformed layout falls back to the defaults", () => {
    const noLayout = parseDocument(JSON.stringify({ version: 1, model: { settings, nodes: [api("api1")], edges: [] } }));
    expect(noLayout.ok && noLayout.doc.layout).toEqual({ positions: { api1: { x: 0, y: 0 } }, viewport: null, notes: [], readOnly: false });
    const badView = parseDocument(doc({ settings, nodes: [], edges: [] }, { positions: {}, viewport: { x: 0, y: 0, zoom: 0 } }));
    expect(badView.ok && badView.doc.layout.viewport).toBeNull();
  });
});

describe("D23c: New design", () => {
  it("reset clears the model and layout and restores the default settings", () => {
    const store = drawn();
    store.getState().select({ kind: "node", id: "api1" });
    store.getState().reset();
    const s = store.getState();
    expect(toDocument(s)).toEqual({
      version: 1,
      model: { settings: { totalUsers: 10_000, hopMs: 1, fastFailMs: 1 }, nodes: [], edges: [] },
      layout: { positions: {}, viewport: null, notes: [], readOnly: false },
    });
    expect(s.selected).toBeNull();
  });
});

describe("D24: kills, notes and read-only in the saved document", () => {
  it("kills, notes and read-only survive a round-trip", () => {
    const store = drawn();
    const s = store.getState();
    s.setKilled("api1", true);
    s.setPrimaryKilled("db1", true);
    s.addNote({ x: 20, y: 200 });
    s.updateNote("note1", "Two API servers, but one LB");
    s.setReadOnly(true);
    const before = toDocument(store.getState());
    expect(before.model.nodes.find((n) => n.id === "api1")).toMatchObject({ killed: true });
    expect(before.layout.notes).toEqual([{ id: "note1", text: "Two API servers, but one LB", x: 20, y: 200 }]);
    expect(before.layout.readOnly).toBe(true);

    const parsed = parseDocument(JSON.stringify(before));
    expect(parsed).toEqual({ ok: true, doc: before });
    const other = createDesignStore();
    if (parsed.ok) other.getState().load(parsed.doc);
    expect(toDocument(other.getState())).toEqual(before);
    expect(other.getState().readOnly).toBe(true);
  });

  it("a malformed note is dropped and a non-boolean readOnly is false; the design still loads", () => {
    const r = parseDocument(doc(
      { settings, nodes: [api("api1")], edges: [] },
      {
        positions: {},
        viewport: null,
        notes: [
          { id: "note1", text: "kept", x: 0, y: 0 },
          { id: "note2", text: 42, x: 0, y: 0 },
          { id: "note3", text: "no position", x: "left", y: 0 },
          "not a note",
        ],
        readOnly: "yes",
      },
    ));
    expect(r.ok && r.doc.layout.notes).toEqual([{ id: "note1", text: "kept", x: 0, y: 0 }]);
    expect(r.ok && r.doc.layout.readOnly).toBe(false);
  });

  it("loading a document replaces the notes and read-only state", () => {
    const store = createDesignStore();
    store.getState().addNote({ x: 0, y: 0 });
    store.getState().setReadOnly(true);
    const r = parseDocument(doc({ settings, nodes: [], edges: [] }));
    if (r.ok) store.getState().load(r.doc);
    expect(store.getState().notes).toEqual([]);
    expect(store.getState().readOnly).toBe(false);
  });
});
