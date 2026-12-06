import { describe, expect, it } from "vitest";
import { topoOrder } from "./order";

const e = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1, carries: "both" as const });

describe("D6 topoOrder (Kahn, ascending-id tie-break)", () => {
  it("chain: client → api → db", () => {
    expect(topoOrder(["client", "api", "db"], [e("client", "api"), e("api", "db")])).toEqual({
      order: ["client", "api", "db"],
      unprocessed: [],
    });
  });

  it("diamond: every node comes after all of its parents", () => {
    const { order } = topoOrder(["a", "b", "c", "d"], [e("a", "b"), e("a", "c"), e("b", "d"), e("c", "d")]);
    expect(order).toEqual(["a", "b", "c", "d"]); // b and c tie ⇒ b first (ascending id)
  });

  it("ties broken by ascending id, not by input order", () => {
    expect(topoOrder(["z", "y", "x"], []).order).toEqual(["x", "y", "z"]);
  });

  it("shuffled node and edge insertion order ⇒ identical result", () => {
    const nodes = ["a", "b", "c", "d"];
    const edges = [e("a", "b"), e("a", "c"), e("b", "d"), e("c", "d")];
    const shuffled = topoOrder([...nodes].reverse(), [edges[3]!, edges[1]!, edges[0]!, edges[2]!]);
    expect(shuffled).toEqual(topoOrder(nodes, edges));
  });

  it("a newly-ready node with a smaller id jumps ahead of older ready nodes", () => {
    // roots: m, z. After m is processed, a becomes ready and must come before z.
    expect(topoOrder(["m", "z", "a"], [e("m", "a")]).order).toEqual(["m", "a", "z"]);
  });

  it("parallel edges between the same pair are fine", () => {
    expect(topoOrder(["a", "b"], [e("a", "b"), { id: "dup", source: "a", target: "b", ratio: 1, carries: "both" as const }]).order).toEqual(["a", "b"]);
  });

  it("empty graph", () => {
    expect(topoOrder([], [])).toEqual({ order: [], unprocessed: [] });
  });

  it("self-loop ⇒ node is unprocessed", () => {
    expect(topoOrder(["a"], [e("a", "a")])).toEqual({ order: [], unprocessed: ["a"] });
  });

  it("cycle with a downstream node: A → B → C → B, C → D", () => {
    // Kahn cannot tell cycle members from nodes stuck behind them; DFS extraction (M2) does that.
    expect(topoOrder(["a", "b", "c", "d"], [e("a", "b"), e("b", "c"), e("c", "b"), e("c", "d")])).toEqual({
      order: ["a"],
      unprocessed: ["b", "c", "d"],
    });
  });

  it("disconnected cycle does not block the valid part", () => {
    expect(topoOrder(["a", "b", "x", "y"], [e("a", "b"), e("x", "y"), e("y", "x")])).toEqual({
      order: ["a", "b"],
      unprocessed: ["x", "y"],
    });
  });
});
