// D38(g): the drafts eval against the local eval Worker. Started by `npm run eval -- glm drafts [ids…]`, never by `npm test`.
import { mkdirSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { createApi } from "../src/tutor/api";
import { DRAFTS } from "./drafts";
import { draftReport, runDraft, summarizeDrafts, type DraftOutcome } from "./drafts-run";
import { isModel } from "./models";
import { table, type Call } from "./run";

const name = process.env.EVAL_MODEL;
const base = process.env.EVAL_URL || "http://127.0.0.1:8787";
const only = process.env.EVAL_ONLY ? process.env.EVAL_ONLY.split(",") : null;

it("drafts", async () => {
  if (!isModel(name)) throw new Error("Give the model: npm run eval -- glm drafts.");
  const cases = only ? DRAFTS.filter((d) => only.includes(d.id)) : DRAFTS;
  if (!cases.length) throw new Error(`No description is called ${only?.join(", ")}.`);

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

  const outcomes: DraftOutcome[] = [];
  for (const [i, d] of cases.entries()) {
    const o = await runDraft(d, call);
    outcomes.push(o);
    console.log(`${i + 1}/${cases.length} ${d.id}: ${o.error ?? (o.passed ? `passed after ${o.calls}` : "failed")}`);
    if (o.error === "QUOTA_USED") {
      console.log("The day's free quota is used up; stopping. The report has the drafts run so far.");
      break;
    }
  }

  const summary = summarizeDrafts(outcomes, name);
  const date = new Date().toISOString().slice(0, 10);
  mkdirSync("evals/results", { recursive: true });
  const file = `evals/results/drafts-${name}-${date}${only ? `-part-${only[0]}` : ""}.md`;
  writeFileSync(file, draftReport(DRAFTS, outcomes, summary, date));
  console.log(`\n${table(summary)}\n\nEvery conversation: ${file}`);
});
