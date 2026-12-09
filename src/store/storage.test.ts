// D23c (M19): autosave when the browser refuses storage. Nothing throws; a refusal is reported once.
import { describe, expect, it } from "vitest";
import { createSaver, readSaved, SAVE_KEY } from "./storage";

/** A Storage stand-in: a map, with switches to refuse reads or writes the way browsers do (they throw). */
function fakeStorage() {
  const data = new Map<string, string>();
  const fake = {
    refuseReads: false,
    refuseWrites: false,
    data,
    getItem(key: string) {
      if (fake.refuseReads) throw new DOMException("The operation is insecure.", "SecurityError");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (fake.refuseWrites) throw new DOMException("Quota exceeded", "QuotaExceededError");
      data.set(key, value);
    },
  };
  return fake;
}

describe("readSaved", () => {
  it("returns the saved text, or null when nothing is saved", () => {
    const s = fakeStorage();
    expect(readSaved(() => s)).toEqual({ ok: true, text: null });
    s.data.set(SAVE_KEY, "{}");
    expect(readSaved(() => s)).toEqual({ ok: true, text: "{}" });
  });
  it("a refused read, or no storage at all, is reported instead of thrown", () => {
    const s = fakeStorage();
    s.refuseReads = true;
    expect(readSaved(() => s)).toEqual({ ok: false });
    expect(readSaved(() => { throw new DOMException("denied", "SecurityError"); })).toEqual({ ok: false });
  });
});

describe("createSaver", () => {
  it("writes under the key and says saved", () => {
    const s = fakeStorage();
    const save = createSaver(() => s);
    expect(save("a")).toBe("saved");
    expect(s.data.get(SAVE_KEY)).toBe("a");
  });
  it("reports the first refusal, stays quiet on the next ones, and reports again after a success", () => {
    const s = fakeStorage();
    const save = createSaver(() => s);
    s.refuseWrites = true;
    expect(save("a")).toBe("failed");
    expect(save("b")).toBe("stillFailing");
    expect(save("c")).toBe("stillFailing");
    s.refuseWrites = false;
    expect(save("d")).toBe("saved");
    expect(s.data.get(SAVE_KEY)).toBe("d");
    s.refuseWrites = true;
    expect(save("e")).toBe("failed");
  });
  it("no storage at all counts as a refused write", () => {
    const save = createSaver(() => { throw new DOMException("denied", "SecurityError"); });
    expect(save("a")).toBe("failed");
    expect(save("b")).toBe("stillFailing");
  });
});
