// D29d: a lesson's design crosses from /learn to the sandbox through sessionStorage.
import { describe, expect, it } from "vitest";
import { OPEN_KEY, sendToSandbox, takeHandoff } from "./handoff";

function fake() {
  const data = new Map<string, string>();
  return { data, storage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) } };
}
const refusing = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };

describe("D29d handoff", () => {
  it("sends the document as JSON under sds:open", () => {
    const { data, storage } = fake();
    expect(sendToSandbox(() => storage, { version: 1 })).toBe(true);
    expect(OPEN_KEY).toBe("sds:open");
    expect(data.get("sds:open")).toBe('{"version":1}');
  });
  it("taking it returns the text once and removes it", () => {
    const { data, storage } = fake();
    sendToSandbox(() => storage, { version: 1 });
    expect(takeHandoff(() => storage)).toBe('{"version":1}');
    expect(data.has("sds:open")).toBe(false);
    expect(takeHandoff(() => storage)).toBeNull();
  });
  it("refused storage: sending says false, taking finds nothing; neither throws", () => {
    expect(sendToSandbox(() => refusing, { version: 1 })).toBe(false);
    expect(takeHandoff(() => refusing)).toBeNull();
    expect(sendToSandbox(() => { throw new Error("no sessionStorage"); }, {})).toBe(false);
  });
});
