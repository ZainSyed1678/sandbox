import { describe, expect, it } from "vitest";
import { validateSchema } from "./schema";

const settings = { totalUsers: 1000, hopMs: 1, fastFailMs: 1 };
const client = { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const api = { id: "api", type: "api", params: { instances: 1, size: "M" } };
const db = { id: "db", type: "sql", params: { size: "M" } };
const edge = (id: string, source: string, target: string, ratio: unknown = 1) => ({ id, source, target, ratio });
const valid = () => ({
  settings: { ...settings },
  nodes: [structuredClone(client), structuredClone(api), structuredClone(db)],
  edges: [edge("e1", "client", "api"), edge("e2", "api", "db")],
});

const codes = (input: unknown) => validateSchema(input).errors.map((e) => e.code);

describe("D11 validateSchema (stages 1–2)", () => {
  it("valid model ⇒ no errors, every element passes through", () => {
    const r = validateSchema(valid());
    expect(r.errors).toEqual([]);
    expect(r.settings).toEqual(settings);
    expect(r.nodes.map((n) => n.id)).toEqual(["client", "api", "db"]);
    expect(r.edges).toHaveLength(2);
  });

  // Wrapped in [ ]: it.each spreads array entries as arguments, so a bare [] would test `undefined`.
  it.each([[null], ["model"], [42], [[]]])("not an object (%j) ⇒ INVALID_FIELD", (input) => {
    expect(codes(input)).toEqual(["INVALID_FIELD"]);
  });

  it("missing settings / nodes not an array ⇒ one error each", () => {
    expect(codes({ nodes: [], edges: [] })).toEqual(["INVALID_FIELD"]);
    expect(codes({ settings, nodes: "x", edges: [] })).toEqual(["INVALID_FIELD"]);
  });

  it("missing node field ⇒ INVALID_FIELD", () => {
    const m = valid();
    delete (m.nodes[1] as Partial<typeof api>).params;
    expect(codes(m)).toEqual(["INVALID_FIELD"]);
  });

  it("wrong param type ⇒ INVALID_FIELD naming the node", () => {
    const m = valid();
    (m.nodes[0]!.params as Record<string, unknown>).readRatio = "0.8";
    const [err] = validateSchema(m).errors;
    expect(err).toMatchObject({ code: "INVALID_FIELD", severity: "error", nodeIds: ["client"], edgeIds: [] });
    expect(err!.message).toContain("readRatio");
  });

  it.each([
    ["readRatio above 1", (m: ReturnType<typeof valid>) => ((m.nodes[0]!.params as Record<string, unknown>).readRatio = 1.01)],
    ["negative ratio", (m: ReturnType<typeof valid>) => (m.edges[0]!.ratio = -1)],
    ["NaN ratio", (m: ReturnType<typeof valid>) => (m.edges[0]!.ratio = NaN)],
    ["Infinity users", (m: ReturnType<typeof valid>) => (m.settings.totalUsers = Infinity)],
    ["fractional instances", (m: ReturnType<typeof valid>) => ((m.nodes[1]!.params as Record<string, unknown>).instances = 1.5)],
    ["zero instances", (m: ReturnType<typeof valid>) => ((m.nodes[1]!.params as Record<string, unknown>).instances = 0)],
    ["unknown size", (m: ReturnType<typeof valid>) => ((m.nodes[2]!.params as Record<string, unknown>).size = "XL")],
  ])("%s ⇒ INVALID_FIELD", (_, mutate) => {
    const m = valid();
    mutate(m);
    expect(codes(m)).toEqual(["INVALID_FIELD"]);
  });

  it("unknown component type ⇒ UNKNOWN_COMPONENT_TYPE", () => {
    const m = valid();
    (m.nodes[2] as { type: string }).type = "kafka";
    expect(codes(m)).toEqual(["UNKNOWN_COMPONENT_TYPE"]);
  });

  it("collects every independent error: bad settings + bad node + bad edge", () => {
    const m = valid();
    m.settings.hopMs = -1;
    (m.nodes[0]!.params as Record<string, unknown>).readRatio = 2;
    m.edges[1]!.ratio = "x";
    const r = validateSchema(m);
    expect(r.errors).toHaveLength(3);
    expect(r.errors.map((e) => [e.nodeIds, e.edgeIds])).toEqual([
      [[], []],
      [["client"], []],
      [[], ["e2"]],
    ]);
  });

  it("valid elements survive next to invalid ones (so stage 3 can check them)", () => {
    const m = valid();
    (m.nodes[1]!.params as Record<string, unknown>).instances = -3;
    const r = validateSchema(m);
    expect(r.nodes.map((n) => n.id)).toEqual(["client", "db"]);
    expect(r.edges).toHaveLength(2);
  });

  it("unknown extra keys are ignored, not errors", () => {
    const m = valid() as Record<string, unknown>;
    m.layout = { x: 1 };
    (m.nodes as Record<string, unknown>[])[0]!.color = "red";
    expect(codes(m)).toEqual([]);
  });

  it("D5c: SQL readReplicas defaults to 0 and replicationCost to 1", () => {
    const r = validateSchema(valid());
    expect(r.nodes.find((n) => n.id === "db")!.params).toEqual({ size: "M", readReplicas: 0, replicationCost: 1 });
  });

  it.each([[-1], [1.5], ["2"]])("D5c: readReplicas %j ⇒ INVALID_FIELD", (readReplicas) => {
    const input = valid();
    input.nodes[2] = { ...db, params: { size: "M", readReplicas } } as never;
    expect(codes(input)).toEqual(["INVALID_FIELD"]);
  });

  it("D5c: negative replicationCost ⇒ INVALID_FIELD", () => {
    const input = valid();
    input.nodes[2] = { ...db, params: { size: "M", replicationCost: -1 } } as never;
    expect(codes(input)).toEqual(["INVALID_FIELD"]);
  });
});

