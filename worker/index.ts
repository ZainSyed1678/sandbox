// D34: Cloudflare's entry point. It only connects Cloudflare's services to handler.ts, which holds the rules.
import { DurableObject } from "cloudflare:workers";
import { handleAccount } from "./account";
import { takeCall } from "./counter";
import { runGroq } from "./groq";
import { handle, type LogEntry } from "./handler";
import { MODEL } from "./prompt";

interface Env {
  AI: Ai;
  COUNTER: DurableObjectNamespace<Counter>;
  /** Secrets, set with `wrangler secret put`; locally in .dev.vars. */
  SESSION_SECRET?: string;
  TURNSTILE_SECRET?: string;
  /** D39: without it there is no fallback. */
  GROQ_API_KEY?: string;
  /** D42: accounts. Without the keys the sign-in button is hidden. */
  DB: D1Database;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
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

const log = (entry: LogEntry) => console.log(JSON.stringify(entry));

export default {
  fetch(request, env) {
    const { SESSION_SECRET, TURNSTILE_SECRET, GROQ_API_KEY, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET } = env;
    const { pathname } = new URL(request.url);
    if (pathname === "/api/account" || pathname.startsWith("/api/auth/")) {
      const ready = env.DB && GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET;
      return handleAccount(
        request,
        ready ? { db: env.DB, clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET, now: Date.now, fetch: (url, init) => fetch(url, init), log } : null,
      );
    }
    // Without its secrets the Worker can't tell people from bots, so the AI stays off.
    if (!SESSION_SECRET || !TURNSTILE_SECRET) return Response.json({ error: "AI_UNAVAILABLE" }, { status: 502 });
    return handle(request, {
      secret: SESSION_SECRET,
      now: Date.now,
      checkBot: (token) => checkBot(TURNSTILE_SECRET, token),
      takeCall: (person) => env.COUNTER.get(env.COUNTER.idFromName(person)).take(),
      runModel: (input) => env.AI.run(MODEL as keyof AiModels, input as never),
      ...(GROQ_API_KEY ? { runFallback: runGroq(GROQ_API_KEY) } : {}),
      log,
    });
  },
} satisfies ExportedHandler<Env>;
