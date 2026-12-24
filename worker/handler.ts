// D34: the AI Worker's two routes. Everything from outside (clock, counter, bot check, model) comes in through Deps.
import { z } from "zod";
import { GROQ_MODEL, MAX_ANSWER_TOKENS, MODEL, type Mode, systemPrompt, tools } from "./prompt";
import { personKey, sessionValid, signSession } from "./session";

const MAX_BODY_BYTES = 32 * 1024;
const MAX_MESSAGES = 40;

const STATUS = {
  BAD_REQUEST: 400,
  SESSION_EXPIRED: 401,
  SIGNED_OUT: 401,
  BOT_CHECK_FAILED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DESIGN_LIMIT: 409,
  TOO_LARGE: 413,
  PERSON_LIMIT: 429,
  SAVE_LIMIT: 429,
  AI_UNAVAILABLE: 502,
  QUOTA_USED: 503,
  STORAGE_UNAVAILABLE: 503,
} as const;
export type ErrorCode = keyof typeof STATUS;

export type LogEntry =
  | { event: "chat"; provider: "cloudflare" | "groq"; model: string; tokensIn: number; tokensOut: number }
  | { event: "AI_UNAVAILABLE" | "QUOTA_USED" | "SIGNIN_FAILED" | "STORAGE_UNAVAILABLE" };

export interface Deps {
  secret: string;
  now(): number;
  /** True when Turnstile accepts the token. */
  checkBot(token: string): Promise<boolean>;
  /** Counts one call; the calls left today, or null when none are. */
  takeCall(person: string): Promise<number | null>;
  runModel(input: object, mode: Mode): Promise<unknown>;
  /** D39: Groq, tried only when the daily quota is gone. Left out when it isn't set up. */
  runFallback?(input: object, mode: Mode): Promise<unknown>;
  log(entry: LogEntry): void;
}

export class Refusal extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}

export const refuse = (code: ErrorCode) => Response.json({ error: code }, { status: STATUS[code] });

const ToolCall = z.strictObject({
  id: z.string(),
  type: z.literal("function"),
  function: z.strictObject({ name: z.string(), arguments: z.string() }),
});
const Message = z.discriminatedUnion("role", [
  z.strictObject({ role: z.literal("user"), content: z.string().min(1) }),
  z.strictObject({ role: z.literal("assistant"), content: z.string(), tool_calls: z.array(ToolCall).min(1).optional() }),
  z.strictObject({ role: z.literal("tool"), tool_call_id: z.string(), content: z.string() }),
]);
// Strict: an extra field (tools, model, a system message) is refused, not ignored.
const ChatBody = z.strictObject({
  session: z.string(),
  mode: z.enum(["sandbox", "scenario", "draft"]),
  messages: z.array(Message).min(1).max(MAX_MESSAGES).refine((m) => m.at(-1)?.role !== "assistant"),
});
const SessionBody = z.strictObject({ token: z.string().min(1) });

// The model's reply, also untrusted. Unknown fields, such as its thinking, are dropped.
const Reply = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(z.object({ id: z.string(), type: z.literal("function"), function: z.object({ name: z.string(), arguments: z.string() }) })).nullish(),
        }),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});

/** Reads at most the limit, so an oversized body is never held in memory. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>, limit = MAX_BODY_BYTES): Promise<T> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > limit) {
      await reader?.cancel();
      throw new Refusal("TOO_LARGE");
    }
    chunks.push(part.value);
  }
  let json: unknown;
  try {
    json = JSON.parse(await new Blob(chunks).text());
  } catch {
    throw new Refusal("BAD_REQUEST");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Refusal("BAD_REQUEST");
  return parsed.data;
}

async function openSession(request: Request, deps: Deps) {
  const { token } = await readBody(request, SessionBody);
  if (!(await deps.checkBot(token))) throw new Refusal("BOT_CHECK_FAILED");
  return { session: await signSession(deps.secret, deps.now()) };
}

async function chat(request: Request, deps: Deps) {
  const { session, mode, messages } = await readBody(request, ChatBody);
  const now = deps.now();
  if (!(await sessionValid(deps.secret, session, now))) throw new Refusal("SESSION_EXPIRED");

  // Counted before the model runs, so parallel requests can't slip past the limit.
  const person = await personKey(deps.secret, request.headers.get("CF-Connecting-IP") ?? "unknown", now);
  const callsLeft = await deps.takeCall(person);
  if (callsLeft === null) throw new Refusal("PERSON_LIMIT");

  const input = {
    messages: [{ role: "system", content: systemPrompt(mode) }, ...messages],
    tools: tools(mode),
    temperature: 0.2,
    max_completion_tokens: MAX_ANSWER_TOKENS,
    chat_template_kwargs: { enable_thinking: false },
  };
  let from: { provider: "cloudflare" | "groq"; model: string } = { provider: "cloudflare", model: MODEL };
  let raw: unknown;
  try {
    raw = await deps.runModel(input, mode);
  } catch (e) {
    if (!quotaUsed(e) || !deps.runFallback) throw e;
    from = { provider: "groq", model: GROQ_MODEL };
    raw = await deps.runFallback(input, mode);
  }
  const reply = Reply.parse(raw);
  const { content, tool_calls } = reply.choices[0]!.message;
  if (!content && !tool_calls?.length) throw new Refusal("AI_UNAVAILABLE");
  deps.log({ event: "chat", ...from, tokensIn: reply.usage?.prompt_tokens ?? 0, tokensOut: reply.usage?.completion_tokens ?? 0 });
  return { message: { role: "assistant", content: content ?? "", ...(tool_calls?.length ? { tool_calls } : {}) }, callsLeft };
}

/** Cloudflare documents 3036 for a used-up daily quota; in practice 4006 comes with the same text, but also for other failures. */
const quotaUsed = (e: unknown) => e instanceof Error && /\b3036\b|daily free allocation/i.test(e.message);

export async function handle(request: Request, deps: Deps): Promise<Response> {
  try {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    if (route === "POST /api/session") return Response.json(await openSession(request, deps));
    if (route === "POST /api/chat") return Response.json(await chat(request, deps));
    throw new Refusal("BAD_REQUEST");
  } catch (e) {
    const code = e instanceof Refusal ? e.code : quotaUsed(e) ? "QUOTA_USED" : "AI_UNAVAILABLE";
    // Only the code: the error's own text could repeat what the student wrote.
    if (code === "AI_UNAVAILABLE" || code === "QUOTA_USED") deps.log({ event: code });
    return refuse(code);
  }
}
