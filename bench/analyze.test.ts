// D10c / D19f benchmark: the full analysis (incl. one SPOF re-run per candidate) on 200 nodes / 400 edges.
// Run with `npm run bench`. Kept out of `npm test` so timing on a slow machine never fails the unit tests.
// The randomness lives here, in a seeded generator; the engine itself stays deterministic.
import { describe, expect, it } from "vitest";
import { analyze } from "../src/engine/analyze";
import { generate } from "./generate";

describe("D19f benchmark", () => {
  it("200 nodes / 400 edges: median full analysis ≤ 100 ms", () => {
    const model = generate();
    expect(model.nodes).toHaveLength(200);
    expect(model.edges).toHaveLength(400);
    const first = analyze(model);
    expect(first.status).not.toBe("invalid"); // a benchmark of the error path would prove nothing

    for (let i = 0; i < 3; i++) analyze(model); // warm-up (JIT)
    const times: number[] = [];
    for (let i = 0; i < 15; i++) {
      const start = performance.now();
      analyze(model);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)]!;
    const spofCandidates = first.status === "invalid" ? 0 : first.spofs.length;
    console.log(`median ${median.toFixed(1)} ms (min ${times[0]!.toFixed(1)}, max ${times.at(-1)!.toFixed(1)}); SPOFs found: ${spofCandidates}`);
    expect(median).toBeLessThanOrEqual(100);
  });
});
