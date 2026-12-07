// D25c golden numbers, hand-calculated before the templates existed. Never edit a number to match the code.
import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import type { AnalysisResult } from "../engine/types";
import { createDesignStore } from "../store/design";
import { parseDocument, toDocument } from "../store/document";
import { TEMPLATES } from "./index";

/** A template exactly as the editor opens it: through parseDocument (D25a). */
function open(id: string) {
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(`no template ${id}`);
  const parsed = parseDocument(JSON.stringify(template.document));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const r = analyze(parsed.doc.model);
  if (r.status === "invalid") throw new Error(JSON.stringify(r.errors));
  return { doc: parsed.doc, r };
}
const sum = (f: { reads: number; writes: number }) => f.reads + f.writes;
const codes = (r: AnalysisResult) => r.warnings.map((w) => w.code);

describe("D25a: the four templates", () => {
  it("are Monolith, Classic 3-tier, Read-heavy and Async, in that order", () => {
    expect(TEMPLATES.map((t) => t.title)).toEqual(["Monolith", "Classic 3-tier", "Read-heavy", "Async processing"]);
  });

  it("each parses, analyses ok, opens editable, places every component and carries notes", () => {
    for (const t of TEMPLATES) {
      const { doc, r } = open(t.id);
      expect(r.status, t.id).toBe("ok");
      expect(doc.layout.readOnly, t.id).toBe(false);
      expect(Object.keys(doc.layout.positions).sort(), t.id).toEqual(doc.model.nodes.map((n) => n.id).sort());
      expect(doc.layout.notes.length, t.id).toBeGreaterThan(0);
    }
  });

  it("opening one replaces the design in the store", () => {
    const store = createDesignStore();
    store.getState().addNode("queue", { x: 0, y: 0 });
    const { doc } = open("monolith");
    store.getState().load(doc);
    expect(toDocument(store.getState())).toEqual(doc);
  });
});

describe("D25c Monolith, 6,000 users: one server is the first wall", () => {
  const { doc, r } = open("monolith");
  it("600 req/s: api1 600 ÷ 500 = 120%, 1/6 dropped; db1 gets 500 ⇒ 50%", () => {
    expect(doc.model.settings.totalUsers).toBe(6000);
    expect(sum(r.clients.client1!.demand)).toBeCloseTo(600);
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(1.2);
    expect(r.nodes.api1!.dropFraction).toBeCloseTo(1 / 6);
    expect(sum(r.nodes.db1!.offered)).toBeCloseTo(500);
    expect(r.nodes.db1!.offeredLoad).toBeCloseTo(0.5);
  });
  it("5/6 succeed; bottleneck api1; $300 a month", () => {
    expect(r.overall.successCombined).toBeCloseTo(5 / 6);
    expect(r.bottlenecks.current).toEqual({ nodeId: "api1", pool: null, offeredLoad: expect.closeTo(1.2) });
    expect(r.cost.monthlyUsd).toBe(300);
  });
});

describe("D25c Classic 3-tier, 12,000 users: replication makes the replica pool the bottleneck", () => {
  const { doc, r } = open("three-tier");
  it("1,200 req/s: LB 12%, each API 400 ÷ 500 = 80%", () => {
    expect(doc.model.settings.totalUsers).toBe(12000);
    expect(sum(r.clients.client1!.demand)).toBeCloseTo(1200);
    expect(r.nodes.lb1!.offeredLoad).toBeCloseTo(0.12);
    for (const id of ["api1", "api2", "api3"]) expect(r.nodes[id]!.offeredLoad, id).toBeCloseTo(0.8);
  });
  it("db1: primary 240 ÷ 1,000 = 24%; replicas 960 + 240 = 1,200 ÷ 1,000 = 120%", () => {
    const pools = r.nodes.db1!.pools!;
    expect(pools.primary.offeredLoad).toBeCloseTo(0.24);
    expect(pools.replicas!.offeredLoad).toBeCloseTo(1.2);
    expect(pools.replicas!.dropFraction).toBeCloseTo(1 / 6);
  });
  it("reads 5/6, writes 1, overall 13/15; replication falls behind; bottleneck db1 replicas; $745", () => {
    expect(r.overall.success.reads).toBeCloseTo(5 / 6);
    expect(r.overall.success.writes).toBeCloseTo(1);
    expect(r.overall.successCombined).toBeCloseTo(13 / 15);
    expect(codes(r)).toContain("REPLICATION_PRESSURE");
    expect(r.bottlenecks.current).toEqual({ nodeId: "db1", pool: "replicas", offeredLoad: expect.closeTo(1.2) });
    expect(r.cost.monthlyUsd).toBe(745);
  });
});

describe("D25c Read-heavy, 12,000 users: a cache takes the reads off the database", () => {
  const { doc, r } = open("read-heavy");
  it("cache1 takes 960 reads; db1 gets 192 misses + 240 writes; replicas 432 ÷ 1,000", () => {
    expect(doc.model.settings.totalUsers).toBe(12000);
    expect(r.nodes.cache1!.offered).toEqual({ reads: expect.closeTo(960), writes: 0 });
    expect(r.nodes.db1!.offered.reads).toBeCloseTo(192);
    expect(r.nodes.db1!.offered.writes).toBeCloseTo(240);
    expect(r.nodes.db1!.pools!.primary.offeredLoad).toBeCloseTo(0.24);
    expect(r.nodes.db1!.pools!.replicas!.offeredLoad).toBeCloseTo(0.432);
  });
  it("cdn1 takes 960 reads, storage1 the 96 misses", () => {
    expect(sum(r.nodes.cdn1!.offered)).toBeCloseTo(960);
    expect(sum(r.nodes.storage1!.offered)).toBeCloseTo(96);
  });
  it("everything succeeds; the APIs tie at 80% ⇒ api1; no double count; $965", () => {
    expect(r.overall.successCombined).toBeCloseTo(1);
    expect(r.bottlenecks.current).toEqual({ nodeId: "api1", pool: null, offeredLoad: expect.closeTo(0.8) });
    expect(codes(r)).not.toContain("DOUBLE_COUNT_READS");
    expect(r.cost.monthlyUsd).toBe(965);
  });
});

describe("D25c Async, 6,000 users: a backlog without failed users", () => {
  const { doc, r } = open("async");
  it("api1 600 ÷ 1,000 = 60%; worker1 120 ÷ 100 = 120%, accepts 100; db1 480 + 100 = 58%", () => {
    expect(doc.model.settings.totalUsers).toBe(6000);
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(0.6);
    expect(sum(r.nodes.queue1!.offered)).toBeCloseTo(120);
    expect(r.nodes.worker1!.offeredLoad).toBeCloseTo(1.2);
    expect(sum(r.nodes.worker1!.accepted)).toBeCloseTo(100);
    expect(sum(r.nodes.db1!.offered)).toBeCloseTo(580);
    expect(r.nodes.db1!.offeredLoad).toBeCloseTo(0.58);
  });
  it("every user succeeds; backlog warning; bottleneck worker1; $560", () => {
    expect(r.overall.successCombined).toBeCloseTo(1);
    expect(codes(r)).toContain("QUEUE_BACKLOG");
    expect(r.bottlenecks.current).toEqual({ nodeId: "worker1", pool: null, offeredLoad: expect.closeTo(1.2) });
    expect(r.cost.monthlyUsd).toBe(560);
  });
});
