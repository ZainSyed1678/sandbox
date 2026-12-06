import { describe, expect, it } from "vitest";
import { accept } from "./accept";

const flow = (reads: number, writes: number) => ({ reads, writes });

describe("D2 accept", () => {
  it("under capacity: 800 offered, capacity 1000 ⇒ nothing dropped", () => {
    const a = accept(flow(640, 160), 1000);
    expect(a.status).toBe("active");
    expect(a.accepted).toEqual(flow(640, 160));
    expect(a.dropFraction).toBe(0);
    expect(a.offeredLoad).toBeCloseTo(0.8);
    expect(a.utilization).toBeCloseTo(0.8);
  });

  it("exactly at capacity ⇒ nothing dropped, load 100%", () => {
    const a = accept(flow(800, 200), 1000);
    expect(a.dropFraction).toBe(0);
    expect(a.offeredLoad).toBeCloseTo(1);
    expect(a.utilization).toBeCloseTo(1);
  });

  it("over capacity: 1400 offered, capacity 1000 ⇒ d = 2/7, load 140%, utilization 100%", () => {
    const a = accept(flow(1120, 280), 1000);
    expect(a.dropFraction).toBeCloseTo(2 / 7);
    expect(a.offeredLoad).toBeCloseTo(1.4);
    expect(a.utilization).toBeCloseTo(1);
  });

  it("drops reads and writes proportionally: 1120 r / 280 w ⇒ 800 r / 200 w", () => {
    const a = accept(flow(1120, 280), 1000);
    expect(a.accepted.reads).toBeCloseTo(800);
    expect(a.accepted.writes).toBeCloseTo(200);
  });

  it("zero case: no traffic, has capacity ⇒ idle", () => {
    expect(accept(flow(0, 0), 1000)).toEqual({
      status: "idle",
      accepted: flow(0, 0),
      dropFraction: 0,
      offeredLoad: 0,
      utilization: 0,
    });
  });

  it("zero case: traffic but no capacity ⇒ down, everything dropped, load null", () => {
    expect(accept(flow(80, 20), 0)).toEqual({
      status: "down",
      accepted: flow(0, 0),
      dropFraction: 1,
      offeredLoad: null,
      utilization: 0,
    });
  });

  it("zero case: no traffic, no capacity ⇒ down", () => {
    expect(accept(flow(0, 0), 0)).toEqual({
      status: "down",
      accepted: flow(0, 0),
      dropFraction: 1,
      offeredLoad: 0,
      utilization: 0,
    });
  });
});
