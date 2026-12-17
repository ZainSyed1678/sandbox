// D37d, D38g: only the eval runners, kept out of `npm test` like the benchmark. No time limit: 50 questions take minutes.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { root: fileURLToPath(new URL("..", import.meta.url)), include: ["evals/run.eval.ts", "evals/drafts.eval.ts"], testTimeout: 0, silent: false },
});
