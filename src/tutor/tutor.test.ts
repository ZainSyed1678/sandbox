// D35c, e, f: the agent graph, the calls to the Worker, and the conversation, all with a fake model.
import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import { parseDocument } from "../store/document";
import { TEMPLATES } from "../templates";
import { createApi, TutorError, type ChatMessage, type Reply } from "./api";
import type { Situation } from "./facts";
import { ask, type Answer, type Exchange } from "./graph";
import { createTutorStore, starters } from "./store";

const situation = (id: string, users?: number): Situation => {
  const parsed = parseDocument(JSON.stringify(TEMPLATES.find((t) => t.id === id)!.document));
  if (!parsed.ok) throw new Error("template did not parse");
  const model = { ...parsed.doc.model, settings: { ...parsed.doc.model.settings, ...(users ? { totalUsers: users } : {}) } };
  return { model, result: analyze(model) };
};
const says = (content: string): Reply => ({ role: "assistant", content });
const calls = (args: string): Reply => ({ role: "assistant", content: "", tool_calls: [{ id: "c", type: "function", function: { name: "what_if", arguments: args } }] });

/** A model that gives these replies in turn, and records what it was sent. */
function script(...replies: Reply[]) {
  const sent: ChatMessage[][] = [];
  let i = 0;
  return { sent, call: async (messages: ChatMessage[]) => (sent.push([...messages]), replies[Math.min(i++, replies.length - 1)]!) };
}
const go = (call: (m: ChatMessage[], s?: AbortSignal) => Promise<Reply>, s = situation("monolith"), question = "Why?", history: Exchange[] = [], signal?: AbortSignal) =>
  ask({ situation: s, question, history, call, ...(signal ? { signal } : {}) });

describe("graph", () => {
  it("shows an answer whose numbers check out", async () => {
    const m = script(says("api1 is at 120%."));
    expect(await go(m.call)).toEqual({ kind: "answer", text: "api1 is at 120%.", comparisons: [] });
    expect(m.sent[0]!.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("THE STUDENT ASKS: Why?") });
  });

  it("runs the engine for what_if, and allows the figures it gave", async () => {
    const m = script(calls('{"instances":[{"id":"api1","count":2}]}'), says("api1's load would fall to 60%."));
    const s = situation("monolith");
    const before = JSON.stringify(s.model);
    const a = await go(m.call, s);
    expect(a).toMatchObject({ kind: "answer", text: "api1's load would fall to 60%.", comparisons: [{ title: "api1 with 2 instances instead of 1" }] });
    expect(m.sent[1]!.at(-1)).toMatchObject({ role: "tool", tool_call_id: "c", content: expect.stringContaining("falls from 120% to 60%") });
    expect(JSON.stringify(s.model)).toBe(before);
  });

  it("sends a refused answer back with the reason", async () => {
    const m = script(says("api1 is at 50%."), says("api1 is at 120%."));
    expect(await go(m.call)).toMatchObject({ kind: "answer", text: "api1 is at 120%." });
    expect(m.sent[1]!.at(-1)!.content).toContain("50% is a figure for db1");
  });

  it("gives the engine's words after 4 failed calls, with any test it ran", async () => {
    const wrong = script(says("api1 is at 50%."));
    expect(await go(wrong.call)).toEqual({ kind: "engine", text: expect.stringContaining("17% of requests fail"), comparisons: [] });
    expect(wrong.sent).toHaveLength(4);
    const loops = script(calls('{"users":12000}'));
    const a = await go(loops.call);
    expect(loops.sent).toHaveLength(4);
    expect(a.kind).toBe("engine");
    expect(a.text).toContain("Your design as it is now: 17% of requests fail");
    expect(a.comparisons[0]!.rows).toContainEqual({ name: "api1 load", before: "120%", after: "240%" });
  });

  it("keeps the last 3 exchanges, as text only", async () => {
    const m = script(says("Fine."));
    await go(m.call, situation("monolith"), "Now?", [1, 2, 3, 4].map((n) => ({ question: `q${n}`, answer: `a${n}`, tested: n === 4 ? ["12,000 users instead of 6,000"] : [] })));
    expect(m.sent[0]!.slice(0, -1).map((x) => x.content)).toEqual(["q2", "a2", "q3", "a3", "q4", "a4"]);
    // The model forgets the last test unless it sits next to the question.
    expect(m.sent[0]!.at(-1)!.content).toMatch(/THE STUDENT ASKS: Now\?\n.*last test was: 12,000 users instead of 6,000/);
  });

  it("passes the Worker's errors on, and stops when cancelled", async () => {
    await expect(go(() => Promise.reject(new TutorError("QUOTA_USED")))).rejects.toMatchObject({ code: "QUOTA_USED" });
    const stop = new AbortController();
    const hangs = go(() => new Promise(() => {}), undefined, undefined, undefined, stop.signal);
    stop.abort();
    await expect(hangs).rejects.toThrow();
  });
});

describe("api", () => {
  const server = (...answers: [number, object][]) => {
    const seen: { path: string; body: Record<string, unknown> }[] = [];
    const fetcher = async (path: string, init: RequestInit) => {
      seen.push({ path, body: JSON.parse(init.body as string) as Record<string, unknown> });
      const [status, body] = answers.shift()!;
      return Response.json(body, { status });
    };
    return { seen, fetcher };
  };
  const ok: [number, object] = [200, { message: says("hi"), callsLeft: 59 }];
  const session = (s: string): [number, object] => [200, { session: s }];

  it("gets one session for many calls, and says which mode it is in", async () => {
    const s = server(session("A"), ok, ok);
    const api = createApi(async () => "token", s.fetcher);
    await api([{ role: "user", content: "x" }], "sandbox");
    await api([{ role: "user", content: "y" }], "scenario");
    expect(s.seen.map((x) => x.path)).toEqual(["/api/session", "/api/chat", "/api/chat"]);
    expect(s.seen[0]!.body).toEqual({ token: "token" });
    expect(s.seen[2]!.body).toEqual({ session: "A", mode: "scenario", messages: [{ role: "user", content: "y" }] });
  });

  it("renews an expired session once", async () => {
    const s = server(session("A"), [401, { error: "SESSION_EXPIRED" }], session("B"), ok);
    expect(await createApi(async () => "t", s.fetcher)([], "sandbox")).toEqual(says("hi"));
    expect(s.seen.at(-1)!.body.session).toBe("B");
    const again = server(session("A"), [401, { error: "SESSION_EXPIRED" }], session("B"), [401, { error: "SESSION_EXPIRED" }]);
    await expect(createApi(async () => "t", again.fetcher)([], "sandbox")).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
  });

  it("reports the Worker's code, and AI_UNAVAILABLE for anything it can't read", async () => {
    const fails = (answer: [number, object]) => createApi(async () => "t", server(session("A"), answer).fetcher)([], "sandbox");
    await expect(fails([429, { error: "PERSON_LIMIT" }])).rejects.toMatchObject({ code: "PERSON_LIMIT" });
    await expect(fails([404, {}])).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    await expect(createApi(async () => "t", () => Promise.reject(new TypeError("offline")))([], "sandbox")).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
  });
});

describe("conversation", () => {
  const answer = (text: string): Answer => ({ kind: "answer", text, comparisons: [] });

  it("adds the question, then its answer, and passes earlier answers on", async () => {
    const histories: unknown[] = [];
    const store = createTutorStore(async ({ question, history }) => (histories.push(history), answer(`re: ${question}`)));
    const first = store.getState().send("one");
    expect(store.getState()).toMatchObject({ busy: true, items: [{ question: "one", answer: null, error: null }] });
    await store.getState().send("ignored while busy");
    await first;
    await store.getState().send("two");
    expect(store.getState().items.map((i) => i.answer?.text)).toEqual(["re: one", "re: two"]);
    expect(histories).toEqual([[], [{ question: "one", answer: "re: one", tested: [] }]]);
  });

  it("remembers which tests an answer was about, for \"and if I also…\"", async () => {
    const histories: unknown[] = [];
    const store = createTutorStore(async ({ history }) => (histories.push(history), { ...answer("ok"), comparisons: [{ title: "12,000 users instead of 6,000", rows: [] }] }));
    await store.getState().send("one");
    await store.getState().send("two");
    expect(histories[1]).toEqual([{ question: "one", answer: "ok", tested: ["12,000 users instead of 6,000"] }]);
  });

  it("shows an error on its question, and leaves it out of the history", async () => {
    let broken = true;
    const seen: unknown[] = [];
    const store = createTutorStore(async ({ history }) => {
      seen.push(history);
      if (broken) throw new TutorError("QUOTA_USED");
      return answer("ok");
    });
    await store.getState().send("one");
    expect(store.getState()).toMatchObject({ busy: false, items: [{ error: "QUOTA_USED", answer: null }] });
    broken = false;
    await store.getState().send("two");
    expect(seen[1]).toEqual([]);
  });

  it("stops, and drops an answer that arrives after a clear", async () => {
    let finish = (_: Answer) => {};
    const store = createTutorStore(() => new Promise((r) => (finish = r)));
    const sending = store.getState().send("one");
    store.getState().stop();
    expect(store.getState()).toMatchObject({ busy: false, items: [{ error: "STOPPED" }] });
    store.getState().clear();
    finish(answer("late"));
    await sending;
    expect(store.getState().items).toEqual([]);
  });
});

describe("starter questions", () => {
  it("fit the design's results", () => {
    const of = (s: Situation) => starters(s.model, s.result);
    expect(of(situation("monolith"))).toEqual(["Why do my requests fail?", "What happens if api1 goes down?", "What happens with 12,000 users?"]);
    expect(of(situation("async"))[0]).toBe("Every user succeeds, so is everything fine?");
    expect(of(situation("read-heavy"))[0]).toBe("Which part breaks first as I grow?");
    const m = situation("monolith").model;
    expect(of({ model: { ...m, edges: [] }, result: analyze({ ...m, edges: [] }) })).toEqual(["What is missing from my design?"]);
  });
});
