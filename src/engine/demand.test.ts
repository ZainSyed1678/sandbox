import { describe, expect, it } from "vitest";
import { clientDemand } from "./demand";

const client = (userShare = 1, requestsPerUserPerMin = 6, readRatio = 0.8) => ({
  userShare,
  requestsPerUserPerMin,
  readRatio,
});

describe("D3 clientDemand", () => {
  it("single client: 1,000 users × 6 rpm ⇒ 100 rps, 80 r / 20 w", () => {
    const d = clientDemand(1000, { c1: client() });
    expect(d.c1!.reads).toBeCloseTo(80);
    expect(d.c1!.writes).toBeCloseTo(20);
  });

  it("splits users by share: 3,000 users, shares 2:1 ⇒ 2,000 / 1,000 users", () => {
    const d = clientDemand(3000, { a: client(2), b: client(1) });
    // 2,000 × 6 / 60 = 200 rps; 1,000 × 6 / 60 = 100 rps
    expect(d.a!.reads + d.a!.writes).toBeCloseTo(200);
    expect(d.b!.reads + d.b!.writes).toBeCloseTo(100);
  });

  it("does not round: 1,000 users over 3 equal shares", () => {
    const d = clientDemand(1000, { a: client(), b: client(), c: client() });
    const total = Object.values(d).reduce((s, f) => s + f.reads + f.writes, 0);
    expect(d.a!.reads + d.a!.writes).toBeCloseTo(100 / 3, 10); // 33.333…, not 33
    expect(total).toBeCloseTo(100, 10);
  });

  it("readRatio 1 ⇒ all reads; readRatio 0 ⇒ all writes", () => {
    const d = clientDemand(1000, { r: client(1, 6, 1), w: client(1, 6, 0) });
    expect(d.r).toEqual({ reads: 50, writes: 0 });
    expect(d.w).toEqual({ reads: 0, writes: 50 });
  });

  it("zero users ⇒ zero demand", () => {
    expect(clientDemand(0, { c1: client() }).c1).toEqual({ reads: 0, writes: 0 });
  });

  it("no clients ⇒ empty result", () => {
    expect(clientDemand(1000, {})).toEqual({});
  });
});
