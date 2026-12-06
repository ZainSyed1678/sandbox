import { describe, expect, it } from "vitest";
import { effectiveRatios } from "./effective";
import type { Carries, Edge, ModelNode } from "./types";

const api = (id: string): ModelNode => ({ id, type: "api", params: { instances: 1, size: "M" } });
const lb = (id: string): ModelNode => ({ id, type: "lb", params: { instances: 1, size: "M" } });
const e = (source: string, target: string, ratio = 1, carries: Carries = "both"): Edge => ({
  id: `${source}->${target}`,
  source,
  target,
  ratio,
  carries,
});
const cache = (id: string, hitRate: number): ModelNode => ({ id, type: "cache", params: { instances: 1, size: "M", hitRate } });
const queue: ModelNode = { id: "queue", type: "queue", params: { instances: 1, size: "M" } };
const dns: ModelNode = { id: "dns", type: "dns", params: {} };
const nodes = [dns, queue, api("api"), lb("lb"), api("a"), api("b"), api("c"), api("db"), api("q"), cache("cache", 0.9), cache("full", 1)];

describe("D1/D5 effectiveRatios", () => {
  it("default: effective = configured, for both classes", () => {
    expect(effectiveRatios(nodes, [e("api", "db", 3)])).toEqual({ "api->db": { reads: 3, writes: 3 } });
  });

  it("carries filter zeroes the other class", () => {
    const r = effectiveRatios(nodes, [e("api", "db", 1, "reads"), e("api", "q", 2, "writes")]);
    expect(r["api->db"]).toEqual({ reads: 1, writes: 0 });
    expect(r["api->q"]).toEqual({ reads: 0, writes: 2 });
  });

  it("independent fan-out on non-LB nodes: API → DB (1) + API → Queue (0.2)", () => {
    const r = effectiveRatios(nodes, [e("api", "db", 1), e("api", "q", 0.2)]);
    expect(r["api->db"]).toEqual({ reads: 1, writes: 1 });
    expect(r["api->q"]).toEqual({ reads: 0.2, writes: 0.2 });
  });

  it("LB even split: weights 1/1/1 ⇒ ⅓ each", () => {
    const r = effectiveRatios(nodes, [e("lb", "a"), e("lb", "b"), e("lb", "c")]);
    for (const id of ["lb->a", "lb->b", "lb->c"]) expect(r[id]!.reads).toBeCloseTo(1 / 3);
  });

  it("LB weighted split: weights 2/1/1 ⇒ ½, ¼, ¼", () => {
    const r = effectiveRatios(nodes, [e("lb", "a", 2), e("lb", "b", 1), e("lb", "c", 1)]);
    expect(r["lb->a"]).toEqual({ reads: 0.5, writes: 0.5 });
    expect(r["lb->b"]).toEqual({ reads: 0.25, writes: 0.25 });
  });

  it("LB normalises per class over the edges that carry it", () => {
    // a carries both, b carries reads only ⇒ reads ½ / ½, writes all to a
    const r = effectiveRatios(nodes, [e("lb", "a"), e("lb", "b", 1, "reads")]);
    expect(r["lb->a"]).toEqual({ reads: 0.5, writes: 1 });
    expect(r["lb->b"]).toEqual({ reads: 0.5, writes: 0 });
  });

  it("LB with no weight for a class ⇒ 0 for that class, no division by zero", () => {
    const r = effectiveRatios(nodes, [e("lb", "a", 1, "reads"), e("lb", "b", 0, "writes")]);
    expect(r["lb->a"]).toEqual({ reads: 1, writes: 0 });
    expect(r["lb->b"]).toEqual({ reads: 0, writes: 0 });
  });

  it("does not mutate configured ratios", () => {
    const edges = [e("lb", "a", 2), e("lb", "b", 2)];
    effectiveRatios(nodes, edges);
    expect(edges.map((x) => x.ratio)).toEqual([2, 2]);
  });

  it("cache: reads forwarded as misses (1 − hit), writes unchanged", () => {
    const r = effectiveRatios(nodes, [e("cache", "db")]);
    expect(r["cache->db"]!.reads).toBeCloseTo(0.1);
    expect(r["cache->db"]!.writes).toBe(1);
  });

  it("cache miss ratio multiplies the configured ratio; carries still applies", () => {
    const r = effectiveRatios(nodes, [e("cache", "db", 2, "reads")]);
    expect(r["cache->db"]!.reads).toBeCloseTo(0.2);
    expect(r["cache->db"]!.writes).toBe(0);
  });

  it("cache with hit rate 1 forwards no reads", () => {
    expect(effectiveRatios(nodes, [e("full", "db")])["full->db"]).toEqual({ reads: 0, writes: 1 });
  });

  it("D15: queue splits between competing consumers: 3 workers ⇒ ⅓ each, not 3×", () => {
    const r = effectiveRatios(nodes, [e("queue", "a"), e("queue", "b"), e("queue", "c")]);
    for (const id of ["queue->a", "queue->b", "queue->c"]) expect(r[id]!.writes).toBeCloseTo(1 / 3);
  });

  it("D17b: DNS with two targets splits like an LB (½ each, not 100% each)", () => {
    const r = effectiveRatios(nodes, [e("dns", "a"), e("dns", "b")]);
    expect(r["dns->a"]).toEqual({ reads: 0.5, writes: 0.5 });
    expect(r["dns->b"]).toEqual({ reads: 0.5, writes: 0.5 });
  });
});
