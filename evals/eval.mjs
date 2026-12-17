// D37d, D38g: `npm run eval -- glm [question ids…]` or `npm run eval -- glm drafts [description ids…]`.
// Vitest takes extra words as file filters, so the model and ids go in the environment.
import { spawnSync } from "node:child_process";

const [model = "", ...rest] = process.argv.slice(2);
const drafts = rest[0] === "drafts";
const only = drafts ? rest.slice(1) : rest;
const run = spawnSync(`npx vitest run --config evals/vitest.config.ts ${drafts ? "evals/drafts.eval.ts" : "evals/run.eval.ts"}`, {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, EVAL_MODEL: model, EVAL_ONLY: only.join(",") },
});
process.exit(run.status ?? 1);
