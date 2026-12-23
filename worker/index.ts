// D34: Cloudflare's entry point. It only connects Cloudflare's services to handler.ts, which holds the rules.
import { DurableObject } from "cloudflare:workers";
import { takeCall } from "./counter";
import { runGroq } from "./groq";
import { handle } from "./handler";
import { MODEL } from "./prompt";

interface Env {
  AI: Ai;
  COUNTER: DurableObjectNamespace<Counter>;
  /** Secrets, set with `wrangler secret put`; locally in .dev.vars. */
  SESSION_SECRET?: string;
  TURNSTILE_SECRET?: string;
  /** D39: without it there is no fallback. */
  GROQ_API_KEY?: string;
}

/** One object per person per day. */
export class Counter extends DurableObject<Env> {
  take(): Promise<number | null> {
    return takeCall(this.ctx.storage, Date.now());
  }
  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

async function checkBot(secret: string, token: string): Promise<boolean> {
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret, response: token }),
  });
  return ((await r.json()) as { success?: boolean }).success === true;
}

export default {
  fetch(request, env) {
    const { SESSION_SECRET, TURNSTILE_SECRET, GROQ_API_KEY } = env;
    // Without its secrets the Worker can't tell people from bots, so the AI stays off.
    if (!SESSION_SECRET || !TURNSTILE_SECRET) return Response.json({ error: "AI_UNAVAILABLE" }, { status: 502 });
    return handle(request, {
      secret: SESSION_SECRET,
      now: Date.now,
      checkBot: (token) => checkBot(TURNSTILE_SECRET, token),
      takeCall: (person) => env.COUNTER.get(env.COUNTER.idFromName(person)).take(),
      runModel: (input) => env.AI.run(MODEL as keyof AiModels, input as never),
      ...(GROQ_API_KEY ? { runFallback: runGroq(GROQ_API_KEY) } : {}),
      log: (entry) => console.log(JSON.stringify(entry)),
    });
  },
} satisfies ExportedHandler<Env>;
