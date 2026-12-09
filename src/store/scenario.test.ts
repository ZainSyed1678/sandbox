// D28d: the scenario player's state and its saved progress.
import { describe, expect, it } from "vitest";
import type { Scenario } from "../scenarios/scenarios";
import { parseDocument, type SavedDocument } from "./document";
import { createScenarioStore, parseProgress } from "./scenario";

const doc = (users: number): SavedDocument => {
  const parsed = parseDocument(JSON.stringify({ version: 1, model: { settings: { totalUsers: users, hopMs: 1, fastFailMs: 1 }, nodes: [], edges: [] }, layout: { positions: {} } }));
  if (!parsed.ok) throw new Error("doc did not parse");
  return parsed.doc;
};
const step = (title: string, hints: number) => ({ title, instruction: "i", goals: [{ kind: "cost" as const, atMost: 1 }], hints: Array.from({ length: hints }, (_, i) => `hint ${i + 1}`) });
const SCENARIOS: Scenario[] = [
  { id: "two-steps", title: "Two steps", kind: "guided", brief: "b", start: doc(1), solution: doc(2), steps: [step("one", 2), step("two", 1)] },
  { id: "challenge", title: "Challenge", kind: "challenge", brief: "b", start: doc(1), solution: doc(2), steps: [step("only", 1)] },
];
const store = () => createScenarioStore(SCENARIOS);

describe("D28d playing", () => {
  it("start begins at step 1 with no hints; an unknown id does nothing", () => {
    const s = store();
    s.getState().start("nope");
    expect(s.getState().active).toBeNull();
    s.getState().start("two-steps");
    expect(s.getState().active).toEqual({ id: "two-steps", step: 0, hints: 0, kept: null });
  });
  it("hints are revealed one at a time, up to the step's count", () => {
    const s = store();
    s.getState().start("two-steps");
    s.getState().showHint();
    s.getState().showHint();
    s.getState().showHint();
    expect(s.getState().active?.hints).toBe(2);
  });
  it("next step resets hints; the last step marks the scenario finished", () => {
    const s = store();
    s.getState().start("two-steps");
    s.getState().showHint();
    s.getState().nextStep();
    expect(s.getState().active).toEqual({ id: "two-steps", step: 1, hints: 0, kept: null });
    s.getState().nextStep();
    expect(s.getState().active?.step).toBe(2); // = steps.length: complete
    expect(s.getState().finished).toEqual(["two-steps"]);
    s.getState().nextStep();
    expect(s.getState().active?.step).toBe(2);
  });
  it("finished ids stay unique and ascending, and survive leaving and restarting", () => {
    const s = store();
    for (const id of ["two-steps", "challenge", "challenge"]) {
      s.getState().start(id);
      while ((s.getState().active?.step ?? 0) < SCENARIOS.find((x) => x.id === id)!.steps.length) s.getState().nextStep();
    }
    s.getState().leave();
    expect(s.getState()).toMatchObject({ active: null, finished: ["challenge", "two-steps"] });
    s.getState().start("challenge");
    expect(s.getState().active?.step).toBe(0);
    expect(s.getState().finished).toEqual(["challenge", "two-steps"]);
  });
  it("comparing keeps the student's design; steps can't be completed until they go back", () => {
    const s = store();
    s.getState().start("two-steps");
    const mine = doc(1234);
    s.getState().compare(mine);
    expect(s.getState().active?.kept).toBe(mine);
    s.getState().nextStep();
    expect(s.getState().active?.step).toBe(0);
    expect(s.getState().back()).toBe(mine);
    expect(s.getState().active?.kept).toBeNull();
    expect(s.getState().back()).toBeNull();
  });
});

describe("D28d saved progress", () => {
  it("round-trips the active scenario, the kept design and the finished ids", () => {
    const s = store();
    s.getState().start("two-steps");
    s.getState().showHint();
    s.getState().compare(doc(1234));
    const text = JSON.stringify({ active: s.getState().active, finished: ["challenge"] });
    expect(parseProgress(text, SCENARIOS)).toEqual({ active: { id: "two-steps", step: 0, hints: 1, kept: doc(1234) }, finished: ["challenge"] });
  });
  it("drops what doesn't fit: unknown ids, a step out of range, too many hints, a broken kept design, junk", () => {
    const active = (a: object) => parseProgress(JSON.stringify({ active: { id: "two-steps", step: 0, hints: 0, kept: null, ...a }, finished: ["gone", "challenge"] }), SCENARIOS);
    expect(active({ id: "gone" })).toEqual({ active: null, finished: ["challenge"] });
    expect(active({ step: 3 }).active).toBeNull();
    expect(active({ step: 2 }).active?.step).toBe(2); // complete is a valid place to be
    expect(active({ hints: 9 }).active?.hints).toBe(2);
    expect(active({ kept: { version: 2 } }).active?.kept).toBeNull();
    expect(parseProgress("{ nope", SCENARIOS)).toEqual({ active: null, finished: [] });
    expect(parseProgress(JSON.stringify({ active: 5, finished: "x" }), SCENARIOS)).toEqual({ active: null, finished: [] });
  });
});
