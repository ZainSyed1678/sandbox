// D38(d, e): the repair loop, with a fake model. Designs and figures from D38(f).
import { describe, expect, it } from "vitest";
import { type ChatMessage, type Reply, TutorError } from "../tutor/api";
import type { Wanted } from "./checks";
import { draftDesign, requestText } from "./draft";

const client = { id: "client1", type: "client" };
const chain = (api: object, db: object) => ({
  nodes: [client, { id: "api1", type: "api", ...api }, { id: "db1", type: "sql", ...db }],
  edges: [
    { from: "client1", to: "api1" },
    { from: "api1", to: "db1" },
  ],
});
/** Everything also goes to ext1, which takes 100 a second: code can't fix that (D38r). At 6,000 users: 16% succeed. */
const throughProvider = (d: ReturnType<typeof chain>) => ({ nodes: [...d.nodes, { id: "ext1", type: "external" }], edges: [...d.edges, { from: "api1", to: "ext1" }] });
/** Only too small at 6,000 users (600 req/s): code grows it. */
const small = chain({ size: "M" }, { size: "S" });
const stuck = throughProvider(small);
/** At 6,000 users: api1 600 ÷ 1,000, db1 600 ÷ 1,000 ⇒ 100%; nothing smaller passes. */
const fixed = chain({ instances: 2, size: "M" }, { size: "M" });
/** As stuck, with api1 at L. */
const bigApi = throughProvider(chain({ size: "L" }, { size: "S" }));
const unfinished = { nodes: [client, { id: "lb1", type: "lb" }], edges: [{ from: "client1", to: "lb1" }] };

const submit = (design: unknown, id = "c1"): Reply => ({
  role: "assistant",
  content: "",
  tool_calls: [{ id, type: "function", function: { name: "submit_design", arguments: typeof design === "string" ? design : JSON.stringify(design) } }],
});
const text = (content: string): Reply => ({ role: "assistant", content });

/** A fake model: answers in turn, and remembers every request. */
function fake(...replies: (Reply | Error)[]) {
  const seen: { messages: ChatMessage[]; mode: string }[] = [];
  const ask = async (messages: ChatMessage[], mode: string) => {
    seen.push({ messages: structuredClone(messages), mode });
    const r = replies[seen.length - 1];
    if (!r) throw new Error("the fake model ran out of answers");
    if (r instanceof Error) throw r;
    return r;
  };
  return { ask, seen };
}

const wanted: Wanted = { users: 6000, highAvailability: false };

describe("the request (D38a)", () => {
  it("states the description and the requirements, in draft mode", async () => {
    expect(requestText("a blog", { users: 6000, highAvailability: true, budget: 300 })).toBe(
      "What the app does: a blog\nUsers: 6,000\nHigh availability: yes\nBudget: $300 a month",
    );
    expect(requestText("a blog", wanted)).toBe("What the app does: a blog\nUsers: 6,000\nHigh availability: no\nBudget: none");
    const { ask, seen } = fake(submit(fixed));
    await draftDesign(ask, "a blog", wanted);
    expect(seen[0]).toEqual({ mode: "draft", messages: [{ role: "user", content: requestText("a blog", wanted) }] });
  });
});

describe("the repair loop (D38d)", () => {
  it("passes on draft 1: one call", async () => {
    const { ask, seen } = fake(submit(fixed));
    const progress: number[] = [];
    const r = await draftDesign(ask, "a blog", wanted, { onProgress: (n) => progress.push(n) });
    expect(r).toMatchObject({ passed: true, calls: 1, problem: null, stopped: null });
    expect(r.best!.checks.every((c) => c.state !== "fail")).toBe(true);
    expect(r.best!.doc.model.settings.totalUsers).toBe(6000);
    expect(seen).toHaveLength(1);
    expect(progress).toEqual([1]);
  });

  it("fails, then passes: the second call answers the tool with every failing sentence and the busiest part", async () => {
    const { ask, seen } = fake(submit(stuck, "c1"), submit(fixed, "c2"));
    const r = await draftDesign(ask, "a blog", wanted);
    expect(r).toMatchObject({ passed: true, calls: 2 });
    const second = seen[1]!.messages;
    expect(second.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
    const reply = second[2] as { tool_call_id: string; content: string };
    expect(reply.tool_call_id).toBe("c1");
    expect(reply.content).toContain("16% succeed at 6,000 users.");
    expect(reply.content).toContain("ext1 (External service");
    expect(reply.content).toContain("OVERLOADED");
    expect(reply.content).toContain("call submit_design again with the whole design");
  });

  it("fails 4 times: stops, and keeps the attempt passing the most checks, the later one on a tie", async () => {
    const { ask, seen } = fake(submit(stuck), submit(unfinished), submit(bigApi), submit(unfinished));
    const r = await draftDesign(ask, "a blog", wanted);
    expect(seen).toHaveLength(4);
    expect(r).toMatchObject({ passed: false, calls: 4, problem: null });
    expect(r.best!.doc.model.nodes[1]).toMatchObject({ id: "api1", params: { size: "L" } }); // stuck and bigApi pass equally many; bigApi is later
    expect(r.best!.checks.find((c) => c.name === "works")!.state).toBe("fail");
  });

  it("no attempt loads: nothing to show, and the last problem says why", async () => {
    const { ask } = fake(submit(unfinished), submit(unfinished), submit("{oops"), submit(unfinished));
    const r = await draftDesign(ask, "a blog", wanted);
    expect(r).toMatchObject({ passed: false, best: null, calls: 4 });
    expect(r.problem).toMatch(/Load balancer "lb1" has no targets/);
  });

  it("a design that can't be built goes back with the builder's reasons", async () => {
    const { ask, seen } = fake(submit("{oops"), submit(fixed));
    await draftDesign(ask, "a blog", wanted);
    expect((seen[1]!.messages[2] as { content: string }).content).toContain("The design isn't valid JSON.");
  });

  it("an answer with no submit_design is asked again as the user", async () => {
    const { ask, seen } = fake(text("Here is a nice design: an API and a database."), submit(fixed));
    const r = await draftDesign(ask, "a blog", wanted);
    expect(r).toMatchObject({ passed: true, calls: 2 });
    expect(seen[1]!.messages.at(-1)).toEqual({ role: "user", content: "No design was submitted. Call submit_design with the whole design." });
  });

  it("answers every tool call, judging only the first submit_design", async () => {
    const two: Reply = { role: "assistant", content: "", tool_calls: [submit(stuck, "a").tool_calls![0]!, submit(fixed, "b").tool_calls![0]!] };
    const { ask, seen } = fake(two, submit(fixed));
    await draftDesign(ask, "a blog", wanted);
    const answers = seen[1]!.messages.slice(2) as { tool_call_id: string; content: string }[];
    expect(answers.map((a) => a.tool_call_id)).toEqual(["a", "b"]);
    expect(answers[0]!.content).toContain("16%");
    expect(answers[1]!.content).toBe("Only the first design in an answer is checked.");
  });

  it("a call the Worker refuses stops the loop, says why, and keeps the best so far", async () => {
    const { ask } = fake(submit(stuck), new TutorError("PERSON_LIMIT"));
    const r = await draftDesign(ask, "a blog", wanted);
    expect(r).toMatchObject({ passed: false, calls: 1, stopped: "PERSON_LIMIT" });
    expect(r.best!.doc.model.nodes[1]).toMatchObject({ params: { size: "M", instances: 2 } }); // grown (D38r)
  });

  it("anything else thrown, such as a stop, is passed on", async () => {
    const stop = new DOMException("stopped", "AbortError");
    const { ask } = fake(stop);
    await expect(draftDesign(ask, "a blog", wanted)).rejects.toBe(stop);
  });
});

describe("code sizes the draft (D38l)", () => {
  it("an oversized draft is shrunk and passes on draft 1, with the steps listed", async () => {
    // 6,000 users: api1 at 3 × L and db1 at L shrink to api1 3 × S (750) and db1 M (1,000).
    const { ask } = fake(submit(chain({ instances: 3, size: "L" }, { size: "L" })));
    const r = await draftDesign(ask, "a blog", wanted);
    expect(r).toMatchObject({ passed: true, calls: 1 });
    expect(r.best!.steps.length).toBeGreaterThan(0);
    expect(r.best!.checks.find((c) => c.name === "notOversized")!.state).toBe("pass");
    expect(r.best!.doc.model.nodes.find((n) => n.id === "db1")!.params).toMatchObject({ size: "M" });
  });

  it("a budget still missed after shrinking goes back with what code shrank", async () => {
    const { ask, seen } = fake(submit(chain({ instances: 3, size: "L" }, { size: "L" })), submit(fixed), submit(fixed), submit(fixed));
    await draftDesign(ask, "a blog", { ...wanted, budget: 100 }); // $100 can't be met: all 4 calls are used
    const reply = (seen[1]!.messages[2] as { content: string }).content;
    expect(reply).toContain("It costs $");
    // Savings each round: api1 L → M $300; then db1 L → M $200 beats api1 M → S $150; then api1 M → S (750 ≥ 600) beats
    // dropping an instance ($100). Ends at api1 3 × S ($150) and db1 M ($200): $350, over $100.
    expect(reply).toContain("It costs $350 a month.");
    expect(reply).toContain("Code already set the smallest sizes that work: api1: L → M, db1: L → M, api1: M → S.");
  });

  it("a draft passing as given has no steps", async () => {
    const { ask } = fake(submit(fixed));
    expect((await draftDesign(ask, "a blog", wanted)).best!.steps).toEqual([]);
  });
});

describe("budget feedback in the loop (D38o)", () => {
  const forum = {
    nodes: [client, { id: "lb1", type: "lb", size: "S" }, { id: "api1", type: "api", size: "M" }, { id: "cache1", type: "cache", size: "S", hitRate: 0.8 }, { id: "sql1", type: "sql", size: "S" }],
    edges: [
      { from: "client1", to: "lb1" },
      { from: "lb1", to: "api1" },
      { from: "api1", to: "cache1", carries: "reads" },
      { from: "cache1", to: "sql1", carries: "reads" },
      { from: "api1", to: "sql1", carries: "writes" },
    ],
  };
  const forumWanted: Wanted = { users: 3000, highAvailability: false, budget: 250 };

  it("over budget by a part it doesn't need: code takes it out and the draft passes (D38t)", async () => {
    const { ask } = fake(submit(forum));
    const r = await draftDesign(ask, "a forum", forumWanted);
    expect(r).toMatchObject({ passed: true, calls: 1 });
    expect(r.best!.steps).toEqual(["cache1: taken out"]);
    expect(Object.keys(r.best!.doc.layout.positions).sort()).toEqual(["api1", "client1", "lb1", "sql1"]);
  });

  it("still over: the feedback says what went, and each part's cost", async () => {
    const { ask, seen } = fake(submit(forum), submit(forum), submit(forum), submit(forum));
    await draftDesign(ask, "a forum", { ...forumWanted, budget: 150 }); // api1 M and sql1 S alone are $200
    const reply = (seen[1]!.messages[2] as { content: string }).content;
    expect(reply).toContain("It costs $200 a month.");
    expect(reply).toContain("Code already set the smallest sizes that work and took out what the checks don't need: cache1: taken out, lb1: taken out.");
    expect(reply).toContain("Each part a month: api1 $100, sql1 $100.");
  });

  it("within budget, no cost lines", async () => {
    const { ask, seen } = fake(submit(stuck), submit(fixed));
    await draftDesign(ask, "a blog", wanted);
    expect((seen[1]!.messages[2] as { content: string }).content).not.toContain("Each part a month");
  });
});

describe("what can fix a part that can't grow (D40d, h)", () => {
  const heard = async (first: object, users: number) => {
    const { ask, seen } = fake(submit(first), submit(fixed), submit(fixed), submit(fixed));
    await draftDesign(ask, "an app", { users, highAvailability: false });
    return (seen[1]!.messages[2] as { content: string }).content;
  };

  it("an outside service over its limit", async () => {
    const reply = await heard({ nodes: [client, { id: "api1", type: "api", size: "L" }, { id: "ext1", type: "external" }], edges: [{ from: "client1", to: "api1" }, { from: "api1", to: "ext1" }] }, 4000);
    expect(reply).toContain("ext1's limit can't be raised. Send it fewer calls, or leave it out if the description doesn't name an outside service.");
  });
});

describe("a repair names the connection to change (D40o)", () => {
  /** What the model is told after this draft. */
  const told = async (nodes: object[], edges: object[]) => {
    const { ask, seen } = fake(submit({ nodes: [client, ...nodes], edges }), submit(fixed));
    await draftDesign(ask, "a shop", wanted);
    return String(seen[1]!.messages.at(-1)!.content);
  };
  const api = { id: "api1", type: "api", size: "L" };
  const cache = { id: "cache1", type: "cache", size: "S" };
  const db = { id: "sql1", type: "sql", size: "M" };
  const enter = { from: "client1", to: "api1" };
  const toCache = { from: "api1", to: "cache1", carries: "reads" };
  const writes = { from: "api1", to: "sql1", carries: "writes" };

  it("a cache with nothing behind it is connected by code, so the draft passes at once (D38u)", async () => {
    const { ask } = fake(submit({ nodes: [client, api, cache, db], edges: [enter, toCache, { from: "api1", to: "sql1" }] }));
    const r = await draftDesign(ask, "a shop", wanted);
    expect(r).toMatchObject({ passed: true, calls: 1 });
    expect(r.best!.steps[0]).toBe("cache1: connected to sql1");
  });
  it("still failing for another reason: the model is told to keep the connection", async () => {
    const text = await told([api, cache, db, { id: "ext1", type: "external" }], [enter, toCache, writes, { from: "api1", to: "ext1" }]);
    expect(text).toContain("Code already added a missing connection, listed below: keep it.");
    expect(text).toContain("cache1: connected to sql1");
  });
  it("no obvious place: says what is needed without naming one", async () => {
    const text = await told([api, cache], [enter, toCache]);
    expect(text).toContain("cache1 needs a connection that carries reads to the part whose answers it keeps.");
  });
  it("a connection out of a database is moved by code, so the draft passes at once (D38v)", async () => {
    const { ask } = fake(submit({ nodes: [client, api, db, { id: "search1", type: "search", size: "S" }], edges: [enter, { from: "api1", to: "sql1" }, { from: "sql1", to: "search1" }] }));
    const r = await draftDesign(ask, "a shop", wanted);
    expect(r).toMatchObject({ passed: true, calls: 1 });
    expect(r.best!.steps.slice(0, 2)).toEqual(["sql1: connection to search1 removed", "api1: connected to search1"]);
  });
  it("still failing for another reason: the model is told to leave it out", async () => {
    const text = await told([api, db, { id: "ext1", type: "external" }], [enter, { from: "api1", to: "sql1" }, { from: "sql1", to: "sql1" }, { from: "api1", to: "ext1" }]);
    expect(text).toContain("Code already removed a connection that can't work, listed below: leave it out.");
    expect(text).toContain("sql1: connection to itself removed");
  });
  it("data nobody reads (D38v): says so, and doesn't blame the busiest part", async () => {
    const text = await told([api, db], [enter, writes]);
    expect(text).toContain("80% of requests are reads, but none of them reach sql1: let api1 read from it too.");
    expect(text).not.toContain("The busiest part:");
  });
  it("parts no traffic reaches are named", async () => {
    const text = await told([api, db, { id: "worker1", type: "worker", size: "S" }], [enter, { from: "api1", to: "sql1" }]);
    expect(text).toContain("Nothing reaches worker1: connect a part that gets traffic to it, or leave it out.");
  });
  it("a draft that loads gets none of these", async () => {
    const { ask, seen } = fake(submit(stuck), submit(fixed));
    await draftDesign(ask, "a shop", wanted);
    expect(String(seen[1]!.messages.at(-1)!.content)).not.toMatch(/Add a connection|Remove the connection|Nothing reaches/);
  });
});

describe("code grows the draft (D38r)", () => {
  it("a draft that is only too small passes on the first call, and says what grew", async () => {
    const { ask, seen } = fake(submit(small));
    const r = await draftDesign(ask, "a blog", wanted);
    expect(r).toMatchObject({ passed: true, calls: 1 });
    expect(r.best!.steps).toEqual(["api1: 1 instance → 2", "db1: S → M"]);
    expect(r.best!.warnings).toEqual([]);
    expect(seen).toHaveLength(1);
  });
  it("still failing: the feedback is about the grown design, and says code set the sizes", async () => {
    const { ask, seen } = fake(submit(stuck), submit(fixed));
    await draftDesign(ask, "a blog", wanted);
    const text = String(seen[1]!.messages.at(-1)!.content);
    // Only ext1 is over: 100 of 600 calls get through ⇒ 16%.
    expect(text).toContain("16% succeed at 6,000 users.");
    expect(text).toContain("- ext1 (External service");
    expect(text).toContain("Code already gave every part the size its traffic needs: api1: 1 instance → 2, db1: S → M.");
    expect(text).not.toContain("smallest sizes");
  });
  it("a provider that refuses calls behind a queue is a warning, not a repair", async () => {
    const paid = {
      nodes: [...fixed.nodes, { id: "queue1", type: "queue", size: "S" }, { id: "worker1", type: "worker", size: "M" }, { id: "ext1", type: "external" }],
      edges: [...fixed.edges, { from: "api1", to: "queue1", carries: "writes" }, { from: "queue1", to: "worker1" }, { from: "worker1", to: "ext1" }],
    };
    const { ask } = fake(submit(paid));
    const r = await draftDesign(ask, "a shop", wanted);
    expect(r).toMatchObject({ passed: true, calls: 1 });
    expect(r.best!.warnings).toEqual(["ext1 refuses 20 calls a second: it allows 100."]);
  });
});
