// D42f (M58): finished lessons, kept in this browser.
import { describe, expect, it } from "vitest";
import { addLessons, clearLessons, countText, finishLesson, LESSONS_KEY, readLessons } from "./lessonProgress";

const KNOWN = ["a", "b", "c"];

function fakeStorage(saved?: string) {
  const data = new Map<string, string>(saved === undefined ? [] : [[LESSONS_KEY, saved]]);
  const fake = {
    refuse: false,
    data,
    getItem(key: string) {
      if (fake.refuse) throw new DOMException("denied", "SecurityError");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (fake.refuse) throw new DOMException("denied", "SecurityError");
      data.set(key, value);
    },
  };
  return fake;
}

describe("readLessons", () => {
  it("nothing saved, damaged text, a wrong shape or refused storage is no progress, never an error", () => {
    for (const text of [undefined, "{", "null", "{}", '"a"', "3"]) expect(readLessons(() => fakeStorage(text), KNOWN)).toEqual([]);
    expect(readLessons(() => { throw new DOMException("denied", "SecurityError"); }, KNOWN)).toEqual([]);
  });
  it("keeps known lessons only, once each, in ascending order", () => {
    expect(readLessons(() => fakeStorage('["c","gone","a",7,null,"c"]'), KNOWN)).toEqual(["a", "c"]);
  });
});

describe("finishLesson", () => {
  it("adds the lesson and saves it; finishing it again changes nothing", () => {
    const s = fakeStorage();
    expect(finishLesson(() => s, "b", [], KNOWN)).toEqual({ finished: ["b"], saved: true });
    expect(finishLesson(() => s, "b", ["b"], KNOWN)).toEqual({ finished: ["b"], saved: true });
    expect(s.data.get(LESSONS_KEY)).toBe('["b"]');
  });
  it("keeps what another tab finished in the meantime", () => {
    const s = fakeStorage('["a"]');
    expect(finishLesson(() => s, "c", [], KNOWN)).toEqual({ finished: ["a", "c"], saved: true });
    expect(s.data.get(LESSONS_KEY)).toBe('["a","c"]');
  });
  it("a refused write still counts on this page and says it wasn't saved", () => {
    const s = fakeStorage();
    s.refuse = true;
    expect(finishLesson(() => s, "b", ["a"], KNOWN)).toEqual({ finished: ["a", "b"], saved: false });
  });
});

describe("without the list of lessons (the sandbox)", () => {
  it("keeps anything shaped like an id and drops the rest", () => {
    const s = fakeStorage('["c","new-one",7,"","a b"]');
    expect(readLessons(() => s)).toEqual(["c", "new-one"]);
    expect(addLessons(() => s, ["a"], [])).toEqual({ finished: ["a", "c", "new-one"], saved: true });
    clearLessons(() => s);
    expect(readLessons(() => s)).toEqual([]);
  });
});

describe("countText", () => {
  it("counts only this list's items", () => {
    expect(countText(["a", "c", "elsewhere"], KNOWN)).toBe("2 of 3 finished");
    expect(countText([], KNOWN)).toBe("0 of 3 finished");
  });
});
