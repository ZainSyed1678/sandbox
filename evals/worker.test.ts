// D37d: the eval Worker runs the real handler with the model it was started with, no limit and no bot check.
import { describe, expect, it } from "vitest";
import worker from "./worker";

const REPLY = { choices: [{ message: { content: "api1 is at 120%." } }], usage: { prompt_tokens: 900, completion_tokens: 40 } };
function env(model?: string) {
  const runs: string[] = [];
  return { runs, env: { AI: { run: async (id: string) => (runs.push(id), REPLY) }, ...(model ? { EVAL_MODEL: model } : {}) } };
}
const post = (path: string, body: object) => new Request(`http://127.0.0.1:8787${path}`, { method: "POST", body: JSON.stringify(body) });
const chat = async (e: ReturnType<typeof env>["env"]) => {
  const { session } = (await (await worker.fetch(post("/api/session", { token: "anything" }), e)).json()) as { session: string };
  return worker.fetch(post("/api/chat", { session, mode: "sandbox", messages: [{ role: "user", content: "Why?" }] }), e);
};

describe("eval worker", () => {
  it("runs the model it was started with and returns the tokens used", async () => {
    const { env: e, runs } = env("granite");
    const r = await chat(e);
    expect(r.status).toBe(200);
    expect(runs).toEqual(["@cf/ibm-granite/granite-4.0-h-micro"]);
    expect(r.headers.get("X-Eval-Model")).toBe("granite");
    expect(r.headers.get("X-Eval-Tokens")).toBe("900,40");
    expect(((await r.json()) as { message: { content: string } }).message.content).toBe("api1 is at 120%.");
  });

  it("has no daily limit", async () => {
    const { env: e } = env("glm");
    for (let i = 0; i < 61; i++) expect((await chat(e)).status).toBe(200);
  });

  it("refuses to start without a model it knows", async () => {
    for (const bad of [undefined, "gpt", "groq"]) {
      const r = await worker.fetch(post("/api/session", { token: "x" }), env(bad).env);
      expect(r.status).toBe(500);
      expect(await r.text()).toMatch(/EVAL_MODEL must be glm, granite or groq/);
    }
  });
});
