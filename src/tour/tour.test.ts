import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import { toModel } from "../store/design";
import { parseDocument } from "../store/document";
import { CHAPTERS, finishedDocument, shots } from "./tour";

const all = shots();
const shot = (start: string) => all.find((s) => s.text.startsWith(start))!;
const loads = (start: string) => {
  const r = analyze(toModel(shot(start).after));
  if (r.status === "invalid") throw new Error(r.errors.map((e) => e.message).join());
  return r;
};

describe("the tour's script", () => {
  it("fills every live value and keeps each caption to two lines", () => {
    for (const s of all) {
      expect(s.text).not.toMatch(/[{}]/);
      expect(s.text.length).toBeLessThanOrEqual(150);
    }
  });

  it("each moment starts where the last one ended", () => {
    for (let i = 1; i < all.length; i++) expect(all[i]!.before).toEqual(all[i - 1]!.after);
  });

  it("only traces connections and frames components that exist", () => {
    for (const s of all)
      for (const step of s.steps) if (step.do === "trace") for (const id of step.edges) expect(s.after.edges.map((e) => e.id)).toContain(id);
  });

  it("has chapters short enough to skip through", () => {
    expect(CHAPTERS).toHaveLength(6);
    for (const c of CHAPTERS) expect(c.moments.length).toBeLessThanOrEqual(7);
  });
});

// Hand-calculated from the registry. Users × 6 a minute ÷ 60.
describe("the tour's numbers", () => {
  it("10,000 users: 1,000 req/s on one medium server (500) = 200%, half dropped", () => {
    const r = loads("The numbers appear");
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(2);
    expect(r.overall.successCombined).toBeCloseTo(0.5);
    expect(shot("The numbers appear").text).toContain("10,000 users send 1,000 requests a second, api1 is at 200%, and only 50% succeed");
  });

  it("three servers: 1,000 ÷ 1,500 = 66%; the medium database is then full (1,000 ÷ 1,000), a large one at 50%", () => {
    expect(loads("Give api1").nodes.api1!.offeredLoad).toBeCloseTo(2 / 3);
    expect(loads("Give api1").nodes.db1!.offeredLoad).toBeCloseTo(1);
    expect(loads("Size works").nodes.db1!.offeredLoad).toBeCloseTo(0.5);
  });

  it("100,000 users: 10,000 ÷ 1,500 = 666%, 15% succeed", () => {
    expect(shot("The Users slider").text).toContain("At 100,000 users, api1 is at 666% and only 15% get through");
  });

  it("the finished design: every part under 70%, nothing dropped, $5,360", () => {
    const r = loads("Work down");
    // 9,500 reads + 500 writes a second.
    expect(r.nodes.lb1!.offeredLoad).toBeCloseTo(10_000 / 20_000);
    expect(r.nodes.api1!.offeredLoad).toBeCloseTo(10_000 / 15_000);
    expect(r.nodes.cache1!.offeredLoad).toBeCloseTo(9_500 / 50_000);
    expect(r.nodes.worker1!.offeredLoad).toBeCloseTo(500 / 800);
    expect(r.nodes.storage1!.offeredLoad).toBeCloseTo((950 + 500) / 40_000);
    // Two large replicas: 950 misses + 500 replicated writes on each ⇒ (950 + 1,000) ÷ 4,000.
    expect(r.nodes.db1!.offeredLoad).toBeCloseTo(1_950 / 4_000);
    expect(r.overall.successCombined).toBeCloseTo(1);
    expect(r.warnings).toEqual([]);
    // lb 2×40 + api 15×200 + cdn 100 + storage 40 + cache 80 + queue 60 + worker 8×100 + db 3×400
    expect(r.cost.monthlyUsd).toBe(80 + 3_000 + 100 + 40 + 80 + 60 + 800 + 1_200);
  });

  it("primary killed with failover on: the replica left carries (950 + 500) ÷ 2,000, and everything still succeeds", () => {
    const r = loads("A replica took over");
    expect(r.nodes.db1!.offeredLoad).toBeCloseTo(0.725);
    expect(shot("A replica took over").text).toContain("100% of requests");
  });
});

it("hands over a document the sandbox opens: editable, nothing down", () => {
  const parsed = parseDocument(JSON.stringify(finishedDocument(all)));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.doc.model.nodes).toHaveLength(9);
  expect(parsed.doc.model.nodes.some((n) => "primaryKilled" in n || "killed" in n)).toBe(false);
  expect(parsed.doc.layout.readOnly).toBe(false);
});
