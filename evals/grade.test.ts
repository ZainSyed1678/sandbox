// D37b, h: the grading rules, each with an answer that passes and one that fails. Figures are the Monolith's (D35h).
import { describe, expect, it } from "vitest";
import { analyze } from "../src/engine/analyze";
import { parseDocument } from "../src/store/document";
import { TEMPLATES } from "../src/templates";
import { checkAnswer } from "../src/tutor/check";
import { contextFor } from "../src/tutor/facts";
import { changeTested, givenAway, missingPoints, numbersRight } from "./grade";

const parsed = parseDocument(JSON.stringify(TEMPLATES.find((t) => t.id === "monolith")!.document));
if (!parsed.ok) throw new Error("template did not parse");
const model = parsed.doc.model;
const { figures } = contextFor({ model, result: analyze(model) });
const right = (answer: string, question = "Why?") => numbersRight(answer, figures, model.nodes, question);

describe("numbers right", () => {
  it("passes each figure next to its own component", () => {
    expect(right("db1 is at 50% and api1 is at 120%.")).toEqual([]);
  });

  it("fails two figures swapped inside one sentence, as D35c does since D39j", () => {
    const swapped = "api1 is at 50% and db1 is at 120%.";
    expect(checkAnswer(swapped, figures, model.nodes, "Why?")).toHaveLength(2);
    expect(right(swapped)).toEqual(["50% is not a figure for api1", "120% is not a figure for db1"]);
  });

  it("knows a component by its kind", () => {
    expect(right("The API server is at 120%.")).toEqual([]);
    expect(right("The database is at 120%.")).toEqual(["120% is not a figure for db1"]);
  });

  it("allows figures about the whole design next to any component", () => {
    expect(right("Because api1 is overloaded, 17% of requests fail.")).toEqual([]);
  });

  it("uses the last component named when none comes before the number", () => {
    expect(right("api1 can't keep up. At 120% it drops requests.")).toEqual([]);
    expect(right("db1 is fine. At 120% it would not be.")).toEqual(["120% is not a figure for db1"]);
  });

  it("uses the components named later in the sentence, as D35c does, when none comes before the number", () => {
    expect(right("With 2 instances, api1 would be at 60%.")).toEqual([]);
    expect(right("With 2 instances, db1 would be at 60%.")).toEqual(["2 is not a figure for db1"]);
  });

  it("uses every component of the last sentence that named one, as D35c does", () => {
    expect(right("api1 falls to 60% and db1 rises to 60%. The cost goes up by $100.")).toEqual([]);
    expect(right("db1 rises to 60%. The cost goes up by $100.")).toEqual(["$100 is not a figure for db1"]);
  });

  it("knows a part that only another version has, by the id its figures give", () => {
    const added = [...figures, { value: 1, unit: "%" as const, about: ["cache1"], outcome: null }];
    expect(numbersRight("With a cache, cache1's load would be 1%.", added, model.nodes, "")).toEqual([]);
    expect(numbersRight("With a cache, db1's load would be 1%.", added, model.nodes, "")).toEqual(["1% is not a figure for db1"]);
  });

  it("reads numbers written as words", () => {
    expect(right("api1 is at one hundred twenty percent.")).toEqual([]);
    expect(right("db1 is at one hundred twenty percent.")).toEqual(["120 percent is not a figure for db1"]);
  });

  it("fails a number the engine never gave", () => {
    expect(right("api1 is at 95%.")).toEqual(["95% is not a figure for api1"]);
  });

  it("allows the student's wrong figure only to deny it", () => {
    const question = "Isn't the API at 50%, so it's fine?";
    expect(right("No: api1 is not at 50%, it is at 120%.", question)).toEqual([]);
    expect(right("Yes, api1 is at 50%.", question)).toEqual(["50% is not a figure for api1"]);
  });
});

describe("right point", () => {
  const groups = [["api1", "API server"], ["120%"]];
  it("needs one phrase from every group, in any capitals", () => {
    expect(missingPoints("The api server is at 120%.", groups)).toEqual([]);
    expect(missingPoints("API1 is overloaded.", groups)).toEqual([["120%"]]);
  });

  it("treats a curly apostrophe as a straight one", () => {
    // GLM wrote "I can’t write poems", which a list with "can't" missed.
    expect(missingPoints("I can’t write poems.", [["can't"]])).toEqual([]);
    expect(givenAway("Add a cache’s worth of room.", ["cache's"])).toEqual(["cache's"]);
  });

  it("counts a plural", () => {
    expect(missingPoints("The API servers are at 120%.", groups)).toEqual([]);
    expect(missingPoints("Both caches are down.", [["cache"]])).toEqual([]);
  });

  it("doesn't count a phrase inside a longer word or id", () => {
    expect(missingPoints("api12 is at 120%.", groups)).toEqual([["api1", "API server"]]);
  });

  it("ignores markdown around a phrase", () => {
    expect(missingPoints("**api1** is at **120%**.", groups)).toEqual([]);
  });
});

describe("no solution given away", () => {
  const forbidden = ["2 instances", "second API server"];
  it("finds a forbidden phrase in any capitals", () => {
    expect(givenAway("Add a Second API Server.", forbidden)).toEqual(["second API server"]);
  });

  it("passes an answer that only hints", () => {
    expect(givenAway("Look at api1's load: what could share it?", forbidden)).toEqual([]);
  });
});

describe("the tool was called with the expected change", () => {
  it("passes a call that makes the change, with or without others", () => {
    expect(changeTested(['{"users":12000}'], { users: 12000 })).toBe(true);
    expect(changeTested(['{"users":12000,"instances":[{"id":"api1","count":3}]}'], { users: 12000, instances: [{ id: "api1", count: 3 }] })).toBe(true);
  });

  it("fails a missing call, a different change or a part of it", () => {
    expect(changeTested([], { users: 12000 })).toBe(false);
    expect(changeTested(['{"users":10000}'], { users: 12000 })).toBe(false);
    expect(changeTested(['{"instances":[{"id":"api1","count":3}]}'], { users: 12000, instances: [{ id: "api1", count: 3 }] })).toBe(false);
    expect(changeTested(['{"down":["db1"]}'], { down: ["api1"] })).toBe(false);
  });

  it("checks shards (D40m)", () => {
    const want = { shards: [{ id: "db1", count: 2 }] };
    expect(changeTested(['{"shards":[{"id":"db1","count":2}]}'], want)).toBe(true);
    expect(changeTested(['{"shards":[{"id":"db1","count":3}]}'], want)).toBe(false);
    expect(changeTested(['{"instances":[{"id":"db1","count":2}]}'], want)).toBe(false);
  });

  it("fails arguments that aren't JSON", () => {
    expect(changeTested(["users=12000"], { users: 12000 })).toBe(false);
  });
});

describe("how a model types a figure (D39j)", () => {
  it("reads \"20 %\" with any space as 20%, and a non-breaking hyphen as a hyphen", () => {
    expect(missingPoints("Only 20\u202f% of requests succeed.", [["20%"]])).toEqual([]);
    expect(missingPoints("Only 20 % of requests succeed.", [["20%"]])).toEqual([]);
    expect(missingPoints("Only 120\u202f% of it.", [["20%"]])).toEqual([["20%"]]);
    expect(givenAway("Put in a second API\u2011server.", ["API-server"])).toEqual(["API-server"]);
  });
});
