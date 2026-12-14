import { describe, expect, it } from "vitest";
import { ARM, CROWN, FEET, fromOrigin, POSES, reachOf, SHOULDER, TIPS, type PoseName } from "./guide";

/** A point of the artwork, in pixels from her hand, in a pose at rest. */
const fromHand = (name: PoseName, p: typeof CROWN, facing = 1) => {
  const { hand, lead, tilt } = POSES[name];
  return fromOrigin(p, reachOf(TIPS[hand], lead), tilt, facing);
};

describe("the tour's guide", () => {
  it("reaches level at 0° and straight up at 90°", () => {
    const fist = ARM + 24; // the fist's touching point is 24 past the wrist
    expect(reachOf(TIPS.fist, 0)).toEqual({ x: SHOULDER.x - fist, y: SHOULDER.y });
    expect(reachOf(TIPS.fist, 90).x).toBeCloseTo(SHOULDER.x);
    expect(reachOf(TIPS.fist, 90).y).toBeCloseTo(SHOULDER.y - fist);
  });

  it("stands the other way round when mirrored", () => {
    const right = fromHand("point", FEET);
    const left = fromHand("point", FEET, -1);
    expect(right.x).toBeGreaterThan(0); // her body is to the right of what she points at
    expect(left).toEqual({ x: -right.x, y: right.y });
  });

  it("keeps her head on the page and below the 60px top bar when she works in it", () => {
    // The slider's thumb is about 20px down, the result strip's lower edge about 50px.
    expect(20 + fromHand("push", CROWN).y).toBeGreaterThan(50);
    expect(50 + fromHand("reach", CROWN).y).toBeGreaterThan(60);
  });

  it("has a different gesture for each kind of thing", () => {
    const looks = Object.values(POSES).map((p) => JSON.stringify(p));
    expect(new Set(looks).size).toBe(looks.length);
  });
});
