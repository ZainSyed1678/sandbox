// D38(a, e): the Draft a design form and preview, without the page. The model is faked; draft.ts has its own tests.
import { describe, expect, it } from "vitest";
import type { SavedDocument } from "../store/document";
import { TutorError } from "../tutor/api";
import type { DraftResult, Drafted } from "./draft";
import { createDraftStore, draftOffered, readForm, type Drafter } from "./store";

const fields = { description: "A personal blog", users: "4,000", highAvailability: false, budget: "" };
const doc = (name: string) => ({ name, layout: { readOnly: false } }) as unknown as SavedDocument;
const own = doc("mine");
const drafted = (d: SavedDocument, passed = true): Drafted => ({
  doc: d,
  steps: [], warnings: [],
  checks: [{ name: "loads", state: passed ? "pass" : "fail", detail: "" }],
});
const result = (best: Drafted | null, more: Partial<DraftResult> = {}): DraftResult => ({ passed: Boolean(best), best, calls: 1, problem: null, stopped: null, ...more });

describe("readForm (D38a)", () => {
  it("reads the four fields", () => {
    expect(readForm(fields)).toEqual({ ok: true, description: "A personal blog", wanted: { users: 4000, highAvailability: false } });
    expect(readForm({ ...fields, highAvailability: true, budget: "$1,500" })).toEqual({
      ok: true,
      description: "A personal blog",
      wanted: { users: 4000, highAvailability: true, budget: 1500 },
    });
  });

  it("lists every problem at once", () => {
    const r = readForm({ description: "  ", users: "2.5", highAvailability: false, budget: "-3" });
    expect(r).toEqual({
      ok: false,
      errors: ["Say what the app does.", "Users must be a whole number from 1 to 1,000,000.", "The budget must be a number of dollars above 0, or left empty."],
    });
  });

  it("keeps users from 1 to 1,000,000 and the text to 300 characters", () => {
    expect(readForm({ ...fields, users: "1" }).ok).toBe(true);
    expect(readForm({ ...fields, users: "1000000" }).ok).toBe(true);
    expect(readForm({ ...fields, users: "0" }).ok).toBe(false);
    expect(readForm({ ...fields, users: "1000001" }).ok).toBe(false);
    expect(readForm({ ...fields, users: "" }).ok).toBe(false);
    expect(readForm({ ...fields, description: "x".repeat(300) }).ok).toBe(true);
    expect(readForm({ ...fields, description: "x".repeat(301) })).toEqual({ ok: false, errors: ["Say what the app does in at most 300 characters."] });
  });
});

describe("the button (D38a)", () => {
  it("is hidden while a scenario is active", () => {
    expect(draftOffered(null)).toBe(true);
    expect(draftOffered({ id: "s", step: 0, hints: 0, kept: null })).toBe(false);
  });
});

describe("the draft store (D38e)", () => {
  /** A drafter that waits until it is told to answer. */
  function held() {
    let answer!: (r: DraftResult) => void;
    let fail!: (e: unknown) => void;
    let progress!: (call: number) => void;
    let signal!: AbortSignal | undefined;
    const drafter: Drafter = (_d, _w, opts) => {
      progress = opts.onProgress!;
      signal = opts.signal;
      return new Promise((res, rej) => {
        answer = res;
        fail = rej;
      });
    };
    return { drafter, answer: (r: DraftResult) => answer(r), fail: (e: unknown) => fail(e), progress: (n: number) => progress(n), signal: () => signal };
  }

  it("opens and closes the form", () => {
    const s = createDraftStore(async () => result(null));
    expect(s.getState().open).toBe(false);
    s.getState().toggle();
    expect(s.getState().open).toBe(true);
    s.getState().toggle();
    expect(s.getState().open).toBe(false);
  });

  it("shows progress, then a passing draft read-only, keeping the student's design", async () => {
    const h = held();
    const s = createDraftStore(h.drafter);
    s.getState().toggle();
    const shown = s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    expect(s.getState().call).toBe(1);
    h.progress(2);
    expect(s.getState().call).toBe(2);
    const d = doc("draft");
    h.answer(result(drafted(d)));
    expect(await shown).toEqual({ ...d, layout: { readOnly: true } });
    expect(s.getState().call).toBe(null);
    expect(s.getState().kept).toBe(own);
    expect(s.getState().result?.passed).toBe(true);
  });

  it("shows the best failing draft the same way", async () => {
    const d = doc("best");
    const s = createDraftStore(async () => result(drafted(d, false), { passed: false, calls: 4 }));
    expect(await s.getState().start("A blog", { users: 4000, highAvailability: false }, own)).toEqual({ ...d, layout: { readOnly: true } });
    expect(s.getState().kept).toBe(own);
  });

  it("changes nothing when no draft opens", async () => {
    const s = createDraftStore(async () => result(null, { passed: false, calls: 4, problem: "Databases don't call other services." }));
    expect(await s.getState().start("A blog", { users: 4000, highAvailability: false }, own)).toBe(null);
    expect(s.getState().kept).toBe(null);
    expect(s.getState().result?.problem).toBe("Databases don't call other services.");
  });

  it("Use this design forgets the kept design; Keep mine gives it back exactly", async () => {
    const s = createDraftStore(async () => result(drafted(doc("draft"))));
    await s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    s.getState().use();
    expect(s.getState()).toMatchObject({ kept: null, result: null, open: false });

    await s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    expect(s.getState().keep()).toBe(own);
    expect(s.getState()).toMatchObject({ kept: null, result: null, open: false });
    expect(s.getState().keep()).toBe(null);
  });

  it("a second draft over the preview still keeps the student's own design", async () => {
    const s = createDraftStore(async () => result(drafted(doc("draft"))));
    await s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    await s.getState().start("A blog", { users: 4000, highAvailability: false }, doc("the first draft"));
    expect(s.getState().keep()).toBe(own);
  });

  it("can't be closed while a draft is previewed, so Use or Keep is always on screen", async () => {
    const s = createDraftStore(async () => result(drafted(doc("draft"))));
    s.getState().toggle();
    await s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    s.getState().toggle();
    expect(s.getState().open).toBe(true);
  });

  it("forgets the kept design when another design replaces the preview", async () => {
    const s = createDraftStore(async () => result(drafted(doc("draft"))));
    await s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    s.getState().drop();
    expect(s.getState()).toMatchObject({ kept: null, result: null, open: false });
  });

  it("says why when the Worker refuses, and keeps the best draft so far", async () => {
    const s = createDraftStore(async () => result(null, { passed: false, calls: 0, stopped: "PERSON_LIMIT" }));
    expect(await s.getState().start("A blog", { users: 4000, highAvailability: false }, own)).toBe(null);
    expect(s.getState().result?.stopped).toBe("PERSON_LIMIT");

    const d = doc("so far");
    const t = createDraftStore(async () => result(drafted(d, false), { passed: false, calls: 2, stopped: "QUOTA_USED" }));
    expect(await t.getState().start("A blog", { users: 4000, highAvailability: false }, own)).toEqual({ ...d, layout: { readOnly: true } });
  });

  it("an error before any call (the bot check) is shown, not thrown", async () => {
    const s = createDraftStore(async () => {
      throw new TutorError("BOT_CHECK_FAILED");
    });
    expect(await s.getState().start("A blog", { users: 4000, highAvailability: false }, own)).toBe(null);
    expect(s.getState()).toMatchObject({ error: "BOT_CHECK_FAILED", call: null, kept: null });

    const t = createDraftStore(async () => {
      throw new Error("something unexpected");
    });
    expect(await t.getState().start("A blog", { users: 4000, highAvailability: false }, own)).toBe(null);
    expect(t.getState()).toMatchObject({ error: "AI_UNAVAILABLE", call: null });
  });

  it("Stop aborts the draft and says Stopped", async () => {
    const h = held();
    const s = createDraftStore(h.drafter);
    const shown = s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    s.getState().stop();
    expect(h.signal()?.aborted).toBe(true);
    h.fail(new DOMException("aborted", "AbortError"));
    expect(await shown).toBe(null);
    expect(s.getState()).toMatchObject({ error: "STOPPED", call: null });
  });

  it("starts nothing while a draft is running", async () => {
    const h = held();
    let calls = 0;
    const s = createDraftStore((...a) => {
      calls++;
      return h.drafter(...a);
    });
    void s.getState().start("A blog", { users: 4000, highAvailability: false }, own);
    expect(await s.getState().start("A blog", { users: 4000, highAvailability: false }, own)).toBe(null);
    expect(calls).toBe(1);
  });
});
