// D37d: `npm run eval -- glm [question ids…]`. Vitest takes extra words as file filters, so the model goes in the environment.
import { spawnSync } from "node:child_process";

const [model = "", ...only] = process.argv.slice(2);
const run = spawnSync("npx vitest run --config evals/vitest.config.ts", {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, EVAL_MODEL: model, EVAL_ONLY: only.join(",") },
});
process.exit(run.status ?? 1);
