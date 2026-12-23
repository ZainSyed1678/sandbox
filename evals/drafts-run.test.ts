// D38(g): the drafts runner, with a fake model. Free.
import { describe, expect, it } from "vitest";
import type { Reply } from "../src/tutor/api";
import { draftReport, runDraft, summarizeDrafts } from "./drafts-run";
import { DRAFTS } from "./drafts";
import type { Call } from "./run";

const submit = (design: unknown): Reply => ({
  role: "assistant",
  content: "",
  tool_calls: [{ id: "c1", type: "function", function: { name: "submit_design", arguments: JSON.stringify(design) } }],
});
const blog = DRAFTS.find((d) => d.id === "blog")!;
const unfinished = { nodes: [{ id: "client1", type: "client" }, { id: "lb1", type: "lb" }], edges: [{ from: "client1", to: "lb1" }] };

/** Answers in turn; 1,000 tokens in and 100 out a call. */
const fake = (...replies: Reply[]): Call => {
  let i = 0;
  return async () => ({ reply: replies[i++]!, tokensIn: 1000, tokensOut: 100 });
};

describe("the drafts runner (D38g)", () => {
  it("grades by the checks and keeps the conversation", async () => {
    const good = await runDraft(blog, fake(submit(blog.reference)));
    expect(good).toMatchObject({ passed: true, calls: 1, tokensIn: 1000, tokensOut: 100, error: null });
    expect(good.turns).toEqual([{ sent: [expect.stringContaining("What the app does: A personal blog")], reply: expect.stringContaining("submit_design({") }]);

    const bad = await runDraft(blog, fake(submit(unfinished), submit(unfinished), submit(unfinished), submit(unfinished)));
    expect(bad).toMatchObject({ passed: false, calls: 4, checks: null, error: null });
    expect(bad.turns[1]!.sent).toEqual([expect.stringContaining("These checks failed:")]); // only the feedback is new

    const late = await runDraft(blog, fake(submit(unfinished), submit(blog.reference)));
    const s = summarizeDrafts([good, bad, late], "glm");
    expect(s.rows.map((r) => [r.measure, r.value])).toEqual([
      ["Passes on the first draft", "1 of 3 (33%)"],
      ["Passes after repairs", "2 of 3 (66%)"],
      ["Passes with a provider refusing calls", "none"],
      ["Failing, by check", "never loaded 1"],
      ["Cost", "7 calls, 64 neurons in all, 21.3 a draft"], // 7 × (1,000 × 5,500 + 100 × 36,400) ÷ 10⁶ = 63.98
      ["Errors", "none"],
    ]);
    const refusing = { ...good, id: "payments", warnings: ["ext1 refuses 20 calls a second: it allows 100."] }; // D38(r)
    expect(summarizeDrafts([good, refusing], "glm").rows[2]!.value).toBe("payments");
    const text = draftReport(DRAFTS, [good, bad], s, "2026-12-16");
    expect(text).toContain("## blog: passed after 1 call");
    expect(text).toContain("**No draft loaded.**");
    expect(text).toContain("These checks failed:");
  });
});
