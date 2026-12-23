// D37d: the eval Worker. Local only, never deployed: the real handler, rules and prompt, with no daily limit,
// no bot check, and the model chosen when it starts (`--var EVAL_MODEL:glm`, `granite`, or `groq`).
// Groq also needs its key: add `--env-file "$PWD/.dev.vars"` (a full path: Node and wrangler read a relative one from different folders).
import { runGroq } from "../worker/groq";
import { handle, type LogEntry } from "../worker/handler";
import { isModel, MODELS } from "./models";

interface Env {
  AI: { run(model: string, input: object): Promise<unknown> };
  EVAL_MODEL?: string;
  GROQ_API_KEY?: string;
}

/** An eval sends more than Groq's 8,000 tokens a minute, so it waits as long as Groq asks. The day's limit still ends the run. */
async function patient(url: string, init: RequestInit): Promise<Response> {
  for (let faults = 0; ; ) {
    const r = await fetch(url, init).catch((e: unknown) => {
      console.log(`Groq couldn't be reached: ${String(e)}`);
      return new Response(null, { status: 599 });
    });
    if (!r.ok && r.status !== 429) console.log(`Groq answered ${r.status}`);
    // A short fault once failed 29 questions in half a second.
    if (r.status >= 500 && ++faults < 4) {
      await new Promise((done) => setTimeout(done, 5000));
      continue;
    }
    const wait = Number(r.headers.get("retry-after") ?? Infinity);
    if (r.status !== 429 || wait > 60) return r;
    await new Promise((done) => setTimeout(done, (wait + 1) * 1000));
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const name = env.EVAL_MODEL;
    if (!isModel(name) || (name === "groq" && !env.GROQ_API_KEY)) return new Response("EVAL_MODEL must be glm, granite or groq (which needs GROQ_API_KEY)", { status: 500 });
    let used: LogEntry | null = null;
    const response = await handle(request, {
      secret: "eval-only",
      now: Date.now,
      checkBot: async () => true,
      takeCall: async () => Infinity,
      runModel: name === "groq" ? runGroq(env.GROQ_API_KEY!, patient) : (input) => env.AI.run(MODELS[name].id, input),
      log: (entry) => void (used = entry),
    });
    const headers = new Headers(response.headers);
    headers.set("X-Eval-Model", name);
    const entry = used as LogEntry | null;
    if (entry?.event === "chat") headers.set("X-Eval-Tokens", `${entry.tokensIn},${entry.tokensOut}`);
    return new Response(response.body, { status: response.status, headers });
  },
};
