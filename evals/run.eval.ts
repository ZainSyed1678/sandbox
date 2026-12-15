// D37d: the eval itself, against the local eval Worker. Started by `npm run eval -- glm` (evals/eval.mjs), never by `npm test`.
import { mkdirSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { createApi } from "../src/tutor/api";
import { isModel } from "./models";
import { QUESTIONS } from "./questions";
import { report, runQuestion, summarize, table, type Call, type Outcome } from "./run";

const name = process.env.EVAL_MODEL;
const base = process.env.EVAL_URL || "http://127.0.0.1:8787";
const only = process.env.EVAL_ONLY ? process.env.EVAL_ONLY.split(",") : null;

it("evals", async () => {
  if (!isModel(name)) throw new Error("Give the model: npm run eval -- glm (or granite).");
  const questions = only ? QUESTIONS.filter((q) => only.includes(q.id)) : QUESTIONS;
  if (!questions.length) throw new Error(`No question is called ${only?.join(", ")}.`);

  let running: string | null;
  try {
    running = (await fetch(`${base}/api/session`, { method: "POST", body: '{"token":"eval"}' })).headers.get("X-Eval-Model");
  } catch {
    throw new Error(`No eval Worker at ${base}. Start it first: npx wrangler dev --config evals/wrangler.jsonc --var EVAL_MODEL:${name}`);
  }
  if (running !== name) throw new Error(`The eval Worker at ${base} runs ${running ?? "something else"}, not ${name}. Restart it with --var EVAL_MODEL:${name}.`);

  let tokens = [0, 0];
  const api = createApi(async () => "eval", async (path, init) => {
    const r = await fetch(base + path, init);
    tokens = (r.headers.get("X-Eval-Tokens") ?? "0,0").split(",").map(Number);
    return r;
  });
  const call: Call = async (messages, mode) => {
    const reply = await api(messages, mode);
    return { reply, tokensIn: tokens[0]!, tokensOut: tokens[1]! };
  };

  const outcomes: Outcome[] = [];
  for (const [i, q] of questions.entries()) {
    const o = await runQuestion(q, call);
    outcomes.push(o);
    console.log(`${i + 1}/${questions.length} ${q.id}: ${o.error ?? (o.shown === false ? "engine's words" : "done")}`);
    if (o.error === "QUOTA_USED") {
      console.log("The day's free neurons are used up; stopping. The report has the questions run so far.");
      break;
    }
  }

  const summary = summarize(outcomes, name);
  const date = new Date().toISOString().slice(0, 10);
  mkdirSync("evals/results", { recursive: true });
  const file = `evals/results/${name}-${date}${only ? "-part" : ""}.md`;
  writeFileSync(file, report(outcomes, summary, date));
  console.log(`\n${table(summary)}\n\nEvery answer: ${file}`);
});
