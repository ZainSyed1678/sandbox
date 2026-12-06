import { describe, expect, it } from "vitest";
import { findCycle } from "./cycle";
import { topoOrder } from "./order";
import type { Edge } from "./types";

const e = (source: string, target: string, id = `${source}->${target}`): Edge => ({ id, source, target, ratio: 1, carries: "both" });

/** Kahn first (as analyze will), then DFS on what Kahn could not process. */
function cycleOf(nodes: string[], edges: Edge[]) {
  return findCycle(topoOrder(nodes, edges).unprocessed, edges);
}

describe("D6 findCycle (DFS on Kahn's leftovers)", () => {
  it("valid DAG ⇒ no cycle", () => {
    expect(cycleOf(["a", "b", "c", "d"], [e("a", "b"), e("a", "c"), e("b", "d"), e("c", "d")])).toBeNull();
  });

  it("self-loop ⇒ [a]", () => {
    expect(cycleOf(["a"], [e("a", "a")])).toEqual({ nodeIds: ["a"], edgeIds: ["a->a"] });
  });

  it("two-node cycle ⇒ [a, b] with both edges", () => {
    expect(cycleOf(["a", "b"], [e("a", "b"), e("b", "a")])).toEqual({
      nodeIds: ["a", "b"],
      edgeIds: ["a->b", "b->a"],
    });
  });

  it("nodes downstream of a cycle are not part of it: A → B → C → B, C → D ⇒ [b, c]", () => {
    expect(cycleOf(["a", "b", "c", "d"], [e("a", "b"), e("b", "c"), e("c", "b"), e("c", "d")])).toEqual({
      nodeIds: ["b", "c"],
      edgeIds: ["b->c", "c->b"],
    });
  });

  it("a downstream node with a smaller id doesn't confuse the search", () => {
    // 'a' is stuck behind the x ⇄ y cycle but is visited first (smallest id).
    expect(cycleOf(["a", "x", "y"], [e("x", "y"), e("y", "x"), e("y", "a")])).toEqual({
      nodeIds: ["x", "y"],
      edgeIds: ["x->y", "y->x"],
    });
  });

  it("disconnected cycle: only the cycle is reported, not the valid part", () => {
    expect(cycleOf(["a", "b", "x", "y"], [e("a", "b"), e("x", "y"), e("y", "x")])?.nodeIds).toEqual(["x", "y"]);
  });

  it("three-node cycle comes back in edge order", () => {
    expect(cycleOf(["a", "b", "c"], [e("c", "a"), e("a", "b"), e("b", "c")])).toEqual({
      nodeIds: ["a", "b", "c"],
      edgeIds: ["a->b", "b->c", "c->a"],
    });
  });

  it("deterministic: parallel edges ⇒ smallest edge id; insertion order doesn't matter", () => {
    const edges = [e("b", "a", "e2"), e("a", "b", "e9"), e("a", "b", "e1")];
    const expected = { nodeIds: ["a", "b"], edgeIds: ["e1", "e2"] };
    expect(cycleOf(["a", "b"], edges)).toEqual(expected);
    expect(cycleOf(["b", "a"], [...edges].reverse())).toEqual(expected);
  });
});
