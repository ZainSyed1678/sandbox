// D39(d, e): the call to Groq, with a fake fetch.
import { describe, expect, it } from "vitest";
import { runGroq } from "./groq";
import { Refusal } from "./handler";

const INPUT = {
  messages: [{ role: "system", content: "rules" }, { role: "user", content: "Why?" }],
  tools: [{ type: "function", function: { name: "what_if" } }],
  temperature: 0.2,
  max_completion_tokens: 800,
  chat_template_kwargs: { enable_thinking: false },
};

function groq(status: number, body: unknown, headers: Record<string, string> = {}) {
  const sent: { url: string; init: RequestInit }[] = [];
  const run = runGroq("test-key", async (url, init) => {
    sent.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers });
  });
  return { run, sent };
}
const code = (p: Promise<unknown>) => p.then(() => "answered", (e: unknown) => (e instanceof Refusal ? e.code : "another error"));

describe("runGroq", () => {
  it("sends the same request with the key and Groq's model, without Cloudflare's own setting", async () => {
    const { run, sent } = groq(200, { choices: [] });
    expect(await run(INPUT, "sandbox")).toEqual({ choices: [] });
    expect(sent[0]!.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(new Headers(sent[0]!.init.headers).get("Authorization")).toBe("Bearer test-key");
    const { chat_template_kwargs: _, ...same } = INPUT;
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ ...same, model: "openai/gpt-oss-120b", reasoning_effort: "low" });
  });

  it("gives a draft 2,000 tokens, because its reasoning counts too; the tutor keeps 800 (D39o)", async () => {
    const { run, sent } = groq(200, { choices: [] });
    for (const mode of ["draft", "sandbox", "scenario"] as const) await run(INPUT, mode);
    expect(sent.map((s) => JSON.parse(String(s.init.body)).max_completion_tokens)).toEqual([2000, 800, 800]);
  });

  it("calls a wait of over 60 seconds, or none given, the daily limit", async () => {
    expect(await code(groq(429, {}, { "retry-after": "61" }).run(INPUT, "sandbox"))).toBe("QUOTA_USED");
    expect(await code(groq(429, {}, { "retry-after": "864" }).run(INPUT, "sandbox"))).toBe("QUOTA_USED");
    expect(await code(groq(429, {}).run(INPUT, "sandbox"))).toBe("QUOTA_USED");
  });

  it("calls a wait of 60 seconds or less AI_UNAVAILABLE: try again in a minute", async () => {
    expect(await code(groq(429, {}, { "retry-after": "60" }).run(INPUT, "sandbox"))).toBe("AI_UNAVAILABLE");
    expect(await code(groq(429, {}, { "retry-after": "2" }).run(INPUT, "sandbox"))).toBe("AI_UNAVAILABLE");
  });

  it("calls every other failure AI_UNAVAILABLE", async () => {
    for (const status of [400, 401, 413, 500, 503]) expect(await code(groq(status, { error: { message: "no" } }).run(INPUT, "sandbox")), String(status)).toBe("AI_UNAVAILABLE");
  });
});
