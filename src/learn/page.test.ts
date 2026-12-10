// D29f: the pure parts of the Learn page. Numbers from D29e.
import { describe, expect, it } from "vitest";
import monolith from "../templates/monolith.json";
import { LESSONS } from "./index";
import { lessonFromHash, padAt, situation, validateLesson, type Lesson } from "./lessons";

describe("D29f the pad at a stop", () => {
  const lesson: Lesson = {
    id: "mono",
    title: "Monolith",
    summary: "One server.",
    document: monolith,
    stops: [
      { title: "Fine", text: "{success}", highlight: ["api1"], users: 4000 },
      { title: "Down", text: "{success}", highlight: [], users: 4000, kill: ["api1"] },
    ],
  };
  it("the stop's model with the lesson's layout, read-only", () => {
    const pad = padAt(lesson, 1);
    expect(pad.ok).toBe(true);
    if (!pad.ok) return;
    expect(pad.text).toBe("0%");
    expect(pad.doc.layout.readOnly).toBe(true);
    expect(pad.doc.layout.positions).toEqual(monolith.layout.positions);
    // The template's notes are written for its own 6,000 users ("600 req/s"); the walkthrough is the explanation.
    expect(monolith.layout.notes.length).toBeGreaterThan(0);
    expect(pad.doc.layout.notes).toEqual([]);
    expect(pad.doc.model.settings.totalUsers).toBe(4000);
    expect(pad.doc.model.nodes.find((n) => n.id === "api1")).toMatchObject({ killed: true });
  });
  it("in words: users, then any failures", () => {
    const at = (i: number) => {
      const pad = padAt(lesson, i);
      if (!pad.ok) throw new Error(pad.problem);
      return situation(pad.doc.model);
    };
    expect(at(0)).toBe("4,000 users");
    expect(at(1)).toBe("4,000 users, api1 down");
  });
  it("the open lesson comes from the URL fragment; unknown or missing opens the first", () => {
    const two = [lesson, { ...lesson, id: "other" }];
    expect(lessonFromHash("#other", two).id).toBe("other");
    expect(lessonFromHash("#nope", two).id).toBe("mono");
    expect(lessonFromHash("", two).id).toBe("mono");
  });
});

describe("D29f sample lesson (Monolith, D29e numbers)", () => {
  it("every shipped lesson is valid content, ids unique", () => {
    for (const l of LESSONS) expect(validateLesson(l), l.id).toEqual([]);
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
  });
  it("Monolith: the four stops read with the engine's numbers", () => {
    const l = LESSONS.find((x) => x.id === "monolith")!;
    const texts = l.stops.map((_, i) => {
      const pad = padAt(l, i);
      if (!pad.ok) throw new Error(pad.problem);
      return [situation(pad.doc.model), pad.text];
    });
    expect(texts).toEqual([
      ["4,000 users", "At 4,000 users the client sends 400 requests a second. api1 runs at 80% and db1 at 40%: 100% succeed, for $300 a month."],
      ["6,000 users", "At 6,000 users, 600 req/s reach api1, more than it can handle: it runs at 120% and drops the rest. db1 only sees 500 (50%). 83% succeed."],
      ["4,000 users, api1 down", "With api1 down, the 400 req/s that arrive have nowhere else to go: 0% succeed and db1 gets 0. A single server is a single point of failure."],
      ["6,000 users", "Latency here is a queueing estimate, not a measurement, and this client doesn't retry: a dropped request is simply lost. Real clients retry, which adds load just when a server is already full (see the Retries lesson)."],
    ]);
  });
});
