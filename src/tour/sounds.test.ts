import { describe, expect, it } from "vitest";
import { samplesOf, SUMS } from "./sounds";

describe("the tour's sounds", () => {
  it.each(Object.entries(SUMS))("%s can be heard and never clips", (_, sum) => {
    const peak = samplesOf(sum, 48_000).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThanOrEqual(1);
  });

  // The pen is cut to the length of its line, and faded then.
  it.each(Object.entries(SUMS).filter(([name]) => name !== "pen"))("%s dies away before it ends, so it doesn't snap off", (_, sum) => {
    const end = samplesOf(sum, 48_000).slice(-48);
    expect(Math.max(...end.map(Math.abs))).toBeLessThan(0.02);
  });
});
