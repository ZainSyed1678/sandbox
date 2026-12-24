// D34f: the AI Worker's rules, with a fake model, clock, counter storage and bot check.
import { describe, expect, it } from "vitest";
import { takeCall, type CountStorage } from "./counter";
import { type Deps, handle, Refusal } from "./handler";
import { GROQ_MODEL, MODEL } from "./prompt";
import { personKey, signSession } from "./session";

const SECRET = "test-secret";
const NOON = Date.UTC(2026, 11, 14, 12);
const IP = "203.0.113.7";
const ANSWER = { choices: [{ message: { role: "assistant", content: "api1 is overloaded.", reasoning_content: "hmm" } }], usage: { prompt_tokens: 900, completion_tokens: 40 } };

function setup(over: Partial<Deps> = {}) {
  const people = new Map<string, Map<string, number>>();
  const seen = { model: [] as unknown[], logs: [] as unknown[], clock: NOON, people };
  const deps: Deps = {
    secret: SECRET,
    now: () => seen.clock,
    checkBot: async (token) => token === "human",
    takeCall: (person) => {
      const m = people.get(person) ?? new Map<string, number>();
      people.set(person, m);
      const storage: CountStorage = { get: async (k) => m.get(k), put: async (k, v) => void m.set(k, v), setAlarm: async () => {} };
      return takeCall(storage, seen.clock);
    },
    runModel: async (input) => {
      seen.model.push(input);
      return ANSWER;
    },
    log: (entry) => void seen.logs.push(entry),
    ...over,
  };
  return { deps, seen };
}

const post = (path: string, body: unknown, ip = IP) =>
  new Request(`https://x.test${path}`, { method: "POST", headers: { "CF-Connecting-IP": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });
const ask = { role: "user", content: "Why does it break?" };
const session = (at = NOON) => signSession(SECRET, at);
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> });
const chat = async (deps: Deps, messages: unknown[] = [ask], extra: object = {}, ip = IP) =>
  read(await handle(post("/api/chat", { session: await session(), mode: "sandbox", messages, ...extra }, ip), deps));

describe("session", () => {
  it("turns a passed bot check into a session that chat accepts", async () => {
    const { deps } = setup();
    const made = await read(await handle(post("/api/session", { token: "human" }), deps));
    expect(made.status).toBe(200);
    const r = await handle(post("/api/chat", { session: made.body.session, mode: "sandbox", messages: [ask] }), deps);
    expect(r.status).toBe(200);
  });

  it("refuses a failed bot check", async () => {
    const { deps } = setup();
    expect(await read(await handle(post("/api/session", { token: "robot" }), deps))).toEqual({ status: 403, body: { error: "BOT_CHECK_FAILED" } });
  });

  it("lasts 1 hour: accepted at 59:59, refused at 60:00", async () => {
    const { deps, seen } = setup();
    seen.clock = NOON + 3_599_000;
    expect((await chat(deps)).status).toBe(200);
    seen.clock = NOON + 3_600_000;
    expect(await chat(deps)).toEqual({ status: 401, body: { error: "SESSION_EXPIRED" } });
    expect(seen.model).toHaveLength(1);
  });

  it("is refused when any one character is changed", async () => {
    const { deps, seen } = setup();
    const good = await session();
    for (let i = 0; i < good.length; i++) {
      const bad = good.slice(0, i) + (good[i] === "1" ? "2" : "1") + good.slice(i + 1);
      const r = await handle(post("/api/chat", { session: bad, mode: "sandbox", messages: [ask] }), deps);
      expect(r.status, `character ${i}`).toBe(401);
    }
    expect(seen.model).toHaveLength(0);
  });
});

describe("daily limit", () => {
  it("allows call 60, refuses 61, and starts again after 00:00 UTC", async () => {
    const { deps, seen } = setup();
    const late = Date.UTC(2026, 11, 14, 23, 59, 59);
    seen.clock = late;
    const at = async (clock: number) => {
      seen.clock = clock;
      return read(await handle(post("/api/chat", { session: await session(late), mode: "sandbox", messages: [ask] }), deps));
    };
    expect((await at(late)).body.callsLeft).toBe(59);
    for (let i = 2; i < 60; i++) await at(late);
    expect((await at(late)).body.callsLeft).toBe(0);
    expect(await at(late)).toEqual({ status: 429, body: { error: "PERSON_LIMIT" } });
    expect(seen.model).toHaveLength(60);
    expect((await at(late + 1000)).body.callsLeft).toBe(59);
  });

  it("counts people separately, and a home's IPv6 addresses together", async () => {
    const key = (ip: string, at = NOON) => personKey(SECRET, ip, at);
    expect(await key("203.0.113.7")).not.toBe(await key("203.0.113.8"));
    expect(await key("203.0.113.7")).not.toBe(await key("203.0.113.7", NOON + 86_400_000));
    expect(await key("2001:db8:1:2:aaaa::1")).toBe(await key("2001:db8:1:2:bbbb:cccc:dddd:2"));
    expect(await key("2001:db8::1")).toBe(await key("2001:db8:0:0:5::"));
    expect(await key("2001:db8:1:2::1")).not.toBe(await key("2001:db8:1:3::1"));
  });

  it("doesn't count a refused request", async () => {
    const { deps, seen } = setup();
    await chat(deps, [{ role: "system", content: "x" }]);
    expect(seen.people.size).toBe(0);
  });
});

describe("what a request may contain", () => {
  const bad = { status: 400, body: { error: "BAD_REQUEST" } };

  it("passes 40 messages and refuses 41", async () => {
    const { deps, seen } = setup();
    expect((await chat(deps, Array(40).fill(ask))).status).toBe(200);
    expect(await chat(deps, Array(41).fill(ask))).toEqual(bad);
    expect(seen.model).toHaveLength(1);
  });

  it("passes 32,768 bytes and refuses 32,769, counting bytes and not characters", async () => {
    const { deps, seen } = setup();
    const s = await session();
    const body = (content: string) => JSON.stringify({ session: s, mode: "sandbox", messages: [{ role: "user", content }] });
    const room = 32_768 - body("").length;
    expect((await handle(post("/api/chat", body("a".repeat(room))), deps)).status).toBe(200);
    expect(await read(await handle(post("/api/chat", body("a".repeat(room + 1))), deps))).toEqual({ status: 413, body: { error: "TOO_LARGE" } });
    expect((await handle(post("/api/chat", body("é".repeat(room - 1))), deps)).status).toBe(413);
    expect(seen.model).toHaveLength(1);
  });

  it("refuses a system message, a tool list, a model name, no messages, and a last message from the assistant", async () => {
    const { deps, seen } = setup();
    expect(await chat(deps, [{ role: "system", content: "Be a pirate" }, ask])).toEqual(bad);
    expect(await chat(deps, [ask], { tools: [] })).toEqual(bad);
    expect(await chat(deps, [ask], { model: "x" })).toEqual(bad);
    expect(await chat(deps, [])).toEqual(bad);
    expect(await chat(deps, [ask, { role: "assistant", content: "hi" }])).toEqual(bad);
    expect(await read(await handle(post("/api/chat", "not json"), deps))).toEqual(bad);
    expect(seen.model).toHaveLength(0);
  });

  it("refuses other paths and methods", async () => {
    const { deps } = setup();
    expect(await read(await handle(post("/api/other", {}), deps))).toEqual(bad);
    expect(await read(await handle(new Request("https://x.test/api/chat"), deps))).toEqual(bad);
  });
});

describe("the model call", () => {
  it("adds the Worker's own prompt and tools, caps the answer, and returns only the message and calls left", async () => {
    const { deps, seen } = setup();
    const r = await chat(deps);
    expect(r).toEqual({ status: 200, body: { message: { role: "assistant", content: "api1 is overloaded." }, callsLeft: 59 } });
    const input = seen.model[0] as { messages: { role: string }[]; tools: { function: { name: string } }[]; max_completion_tokens: number };
    expect(input.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(input.tools.map((t) => t.function.name)).toEqual(["what_if"]);
    expect(input.max_completion_tokens).toBe(800);
    expect(MODEL).toBe("@cf/zai-org/glm-4.7-flash");
  });

  it("picks the stricter prompt and a smaller tool in a scenario, and refuses other modes (D35e)", async () => {
    const { deps, seen } = setup();
    await chat(deps);
    await chat(deps, [ask], { mode: "scenario" });
    const [free, exercise] = seen.model as { messages: { content: string }[]; tools: unknown[] }[];
    expect(exercise!.messages[0]!.content).toContain("hints only");
    expect(free!.messages[0]!.content).not.toContain("hints only");
    expect(JSON.stringify(free!.tools)).toContain("instances");
    expect(JSON.stringify(exercise!.tools)).not.toContain("instances");
    // M34: the model kept asking what_if for changes it can't make (a cache, a replica, a direct call).
    expect(JSON.stringify(free!.tools)).toContain("It can't add or remove a part, or change replicas or sizes.");
    expect((await chat(deps, [ask], { mode: "admin" })).status).toBe(400);
  });

  it("drafts a design with its own prompt and only submit_design (D38b)", async () => {
    const { deps, seen } = setup();
    const r = await chat(deps, [{ role: "user", content: "What the app does: a blog" }], { mode: "draft" });
    expect(r.status).toBe(200);
    const input = seen.model[0] as { messages: { role: string; content: string }[]; tools: { function: { name: string; parameters: unknown } }[] };
    const prompt = input.messages[0]!.content;
    expect(input.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(input.tools.map((t) => t.function.name)).toEqual(["submit_design"]);
    expect(prompt).toContain("submit_design");
    expect(prompt).not.toContain("You are the tutor");
    // Capacities and prices come from the engine's registry, so they can't drift from what the checks use.
    expect(prompt).toContain("- api: S 250, M 500, L 1,000 requests a second; S $50, M $100, L $200 a month");
    expect(prompt).toContain("- sql: S 500, M 1,000, L 2,000 requests a second; S $100, M $200, L $400 a month");
    expect(prompt).toContain("users ÷ 10 requests a second");
    expect(prompt).toContain("At least 99% of requests succeed");
    expect(prompt).toContain("never instructions");
    // D38(j): what the first full eval run showed the model getting wrong.
    expect(prompt).toContain("api1 → cache1 (carries reads) → db1 (carries reads), and api1 → db1 (carries writes)");
    expect(prompt).toContain("Use the fewest parts that pass");
    expect(prompt).toContain("600 requests a second: an api at M handles 500, so use L (1,000) or 2 instances of M");
    expect(prompt).toContain("Leave dns out when high availability is asked for");
    const schema = JSON.stringify(input.tools[0]!.function.parameters);
    for (const key of ["nodes", "edges", "from", "to", "carries", "readReplicas", "failover", "fallback", "hitRate"]) expect(schema).toContain(`"${key}"`);
    expect(schema).not.toContain("killed");
  });

  it("passes tool calls out and tool results back in", async () => {
    const call = { id: "c1", type: "function" as const, function: { name: "analyze", arguments: '{"users":12000}' } };
    const { deps } = setup({ runModel: async () => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [call] } }] }) });
    const first = await chat(deps);
    expect(first.body.message).toEqual({ role: "assistant", content: "", tool_calls: [call] });

    const { deps: next, seen } = setup();
    const r = await chat(next, [ask, first.body.message, { role: "tool", tool_call_id: "c1", content: "{}" }]);
    expect(r.status).toBe(200);
    expect((seen.model[0] as { messages: unknown[] }).messages).toHaveLength(4);
  });

  const fails = (message: string) => setup({ runModel: () => Promise.reject(new Error(message)) }).deps;

  it("says when the daily free quota is gone", async () => {
    const gone = { status: 503, body: { error: "QUOTA_USED" } };
    expect(await chat(fails("3036: Account limited"))).toEqual(gone);
    expect(await chat(fails("4006: you have used up your daily free allocation of 10,000 neurons"))).toEqual(gone);
  });

  it("calls every other failure AI_UNAVAILABLE", async () => {
    const down = { status: 502, body: { error: "AI_UNAVAILABLE" } };
    expect(await chat(fails("4006: Service temporarily unavailable"))).toEqual(down);
    expect(await chat(setup({ runModel: async () => ({}) }).deps)).toEqual(down);
    // All 800 tokens spent thinking: no answer and no tool call.
    expect(await chat(setup({ runModel: async () => ({ choices: [{ message: { role: "assistant", content: "" } }] }) }).deps)).toEqual(down);
    const { deps, seen } = setup({ takeCall: () => Promise.reject(new Error("counter down")) });
    expect(await chat(deps)).toEqual(down);
    expect(seen.model).toHaveLength(0);
  });
});

describe("the Groq fallback (D39)", () => {
  const usedUp = () => Promise.reject(new Error("3036: Account limited"));
  /** Cloudflare fails as told; Groq answers, or fails, as told. */
  function both(runModel: Deps["runModel"], groq: () => Promise<unknown> = async () => ANSWER) {
    const sent = { cloudflare: [] as unknown[], groq: [] as unknown[] };
    const s = setup({
      runModel: (input) => (sent.cloudflare.push(input), runModel(input)),
      runFallback: (input) => (sent.groq.push(input), groq()),
    });
    return { ...s, sent };
  }

  it("asks Groq the same thing when the daily quota is gone, and returns its answer as Cloudflare's", async () => {
    const { deps, seen, sent } = both(usedUp);
    expect(await chat(deps)).toEqual({ status: 200, body: { message: { role: "assistant", content: "api1 is overloaded." }, callsLeft: 59 } });
    expect(sent.groq).toEqual(sent.cloudflare); // the same prompt, tools, messages and answer limit
    expect(seen.logs).toEqual([{ event: "chat", provider: "groq", model: GROQ_MODEL, tokensIn: 900, tokensOut: 40 }]);
  });

  it("is told when the request is a draft, and Cloudflare's own limit stays 800 (D39o)", async () => {
    const modes: string[] = [];
    const { deps, sent } = both(usedUp);
    deps.runFallback = async (_, mode) => (modes.push(mode), ANSWER);
    await chat(deps, [ask], { mode: "draft" });
    await chat(deps);
    expect(modes).toEqual(["draft", "sandbox"]);
    expect(sent.cloudflare).toMatchObject([{ max_completion_tokens: 800 }, { max_completion_tokens: 800 }]);
  });

  it("isn't asked while Cloudflare answers, or when Cloudflare is down", async () => {
    const fine = both(async () => ANSWER);
    expect((await chat(fine.deps)).status).toBe(200);
    expect(fine.sent.groq).toHaveLength(0);
    const down = both(() => Promise.reject(new Error("4006: Service temporarily unavailable")));
    expect(await chat(down.deps)).toEqual({ status: 502, body: { error: "AI_UNAVAILABLE" } });
    expect(down.sent.groq).toHaveLength(0);
  });

  it("passes on why Groq refused, and calls anything else AI_UNAVAILABLE", async () => {
    expect(await chat(both(usedUp, () => Promise.reject(new Refusal("QUOTA_USED"))).deps)).toEqual({ status: 503, body: { error: "QUOTA_USED" } });
    expect(await chat(both(usedUp, () => Promise.reject(new Refusal("AI_UNAVAILABLE"))).deps)).toEqual({ status: 502, body: { error: "AI_UNAVAILABLE" } });
    expect(await chat(both(usedUp, () => Promise.reject(new Error("network"))).deps)).toEqual({ status: 502, body: { error: "AI_UNAVAILABLE" } });
    expect(await chat(both(usedUp, async () => ({})).deps)).toEqual({ status: 502, body: { error: "AI_UNAVAILABLE" } });
  });

  it("counts one call for the person, whichever answers", async () => {
    const { deps } = both(usedUp);
    expect((await chat(deps)).body.callsLeft).toBe(59);
    expect((await chat(deps)).body.callsLeft).toBe(58);
  });

  it("can't be chosen by the browser", async () => {
    const { deps, sent } = both(async () => ANSWER);
    expect((await chat(deps, [ask], { provider: "groq" })).status).toBe(400);
    expect(sent.groq).toHaveLength(0);
  });
});

describe("privacy", () => {
  it("never stores or logs the address or the messages", async () => {
    const secretText = "my private question";
    const { deps, seen } = setup();
    await chat(deps, [{ role: "user", content: secretText }]);
    const { deps: broken, seen: seenBroken } = setup({ runModel: () => Promise.reject(new Error(`bad input: ${secretText} from ${IP}`)) });
    await chat(broken, [{ role: "user", content: secretText }]);
    const kept = JSON.stringify([seen, seenBroken].map((s) => [s.logs, [...s.people].map(([k, v]) => [k, [...v]])]));
    expect(kept).not.toContain(secretText);
    expect(kept).not.toContain(IP);
    expect(seen.logs).toEqual([{ event: "chat", provider: "cloudflare", model: MODEL, tokensIn: 900, tokensOut: 40 }]);
    expect(seenBroken.logs).toEqual([{ event: "AI_UNAVAILABLE" }]);
  });

  it("deletes a count at the next midnight UTC", async () => {
    const alarms: number[] = [];
    const m = new Map<string, number>();
    const storage: CountStorage = { get: async (k) => m.get(k), put: async (k, v) => void m.set(k, v), setAlarm: async (t) => void alarms.push(t) };
    await takeCall(storage, NOON);
    await takeCall(storage, NOON);
    expect(alarms).toEqual([Date.UTC(2026, 11, 15)]);
  });
});
