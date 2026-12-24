// D39(d, e): one call to Groq, the free fallback for when Cloudflare's daily quota is used. Its reply has Cloudflare's shape.
import { Refusal } from "./handler";
import { GROQ_DRAFT_TOKENS, GROQ_MODEL, type Mode } from "./prompt";

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export const runGroq =
  (key: string, fetcher: Fetcher = (url, init) => fetch(url, init)) =>
  async (input: object, mode: Mode): Promise<unknown> => {
    // chat_template_kwargs is Cloudflare's way to turn thinking off; Groq's is reasoning_effort. JSON leaves undefined out.
    const body = { ...input, chat_template_kwargs: undefined, model: GROQ_MODEL, reasoning_effort: "low", ...(mode === "draft" ? { max_completion_tokens: GROQ_DRAFT_TOKENS } : {}) };
    const r = await fetcher("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    if (r.ok) return r.json();
    // A short wait is the per-minute limit, which "try again in a minute" describes; a long one, or none given, is the day's.
    const wait = Number(r.headers.get("retry-after") ?? Infinity);
    throw new Refusal(r.status === 429 && wait > 60 ? "QUOTA_USED" : "AI_UNAVAILABLE");
  };
