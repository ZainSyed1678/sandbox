// D38(g): every eval description has a reference design that builds and passes all six checks. Free: no model call.
import { describe, expect, it } from "vitest";
import { buildDraft } from "../src/agents/build";
import { checkDraft } from "../src/agents/checks";
import { DRAFTS } from "./drafts";

describe("the 35 draft descriptions (D38g)", () => {
  it("are 35, with unique ids: 15 plain, 10 highly available, 10 with a budget", () => {
    expect(DRAFTS).toHaveLength(35);
    expect(new Set(DRAFTS.map((d) => d.id)).size).toBe(35);
    expect(DRAFTS.filter((d) => d.wanted.budget !== undefined)).toHaveLength(10);
    expect(DRAFTS.filter((d) => d.wanted.highAvailability && d.wanted.budget === undefined)).toHaveLength(10);
  });

  it.each(DRAFTS.map((d) => [d.id, d] as const))("%s: the reference design passes every check", (_, d) => {
    const built = buildDraft(JSON.stringify(d.reference), d.wanted);
    if (!built.ok) throw new Error(built.problems.join(" "));
    const failed = checkDraft(built.doc.model, d.wanted).filter((c) => c.state === "fail");
    expect(failed.map((c) => `${c.name}: ${c.detail}`)).toEqual([]);
  });
});
