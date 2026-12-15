// D37d: the eval Worker. Local only, never deployed: the real handler, rules and prompt, with no daily limit,
// no bot check, and the model chosen when it starts (`--var EVAL_MODEL:glm` or `granite`).
import { handle, type LogEntry } from "../worker/handler";
import { isModel, MODELS } from "./models";

interface Env {
  AI: { run(model: string, input: object): Promise<unknown> };
  EVAL_MODEL?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const name = env.EVAL_MODEL;
    if (!isModel(name)) return new Response("EVAL_MODEL must be glm or granite", { status: 500 });
    let used: LogEntry | null = null;
    const response = await handle(request, {
      secret: "eval-only",
      now: Date.now,
      checkBot: async () => true,
      takeCall: async () => Infinity,
      runModel: (input) => env.AI.run(MODELS[name].id, input),
      log: (entry) => void (used = entry),
    });
    const headers = new Headers(response.headers);
    headers.set("X-Eval-Model", name);
    const entry = used as LogEntry | null;
    if (entry?.event === "chat") headers.set("X-Eval-Tokens", `${entry.tokensIn},${entry.tokensOut}`);
    return new Response(response.body, { status: response.status, headers });
  },
};
