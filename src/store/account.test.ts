// D42(e–f): the browser's side of accounts, with a fake Worker.
import { describe, expect, it } from "vitest";
import { createAccount, type Finished } from "./account";
import { createCloud, parseLink } from "./cloud";

type Reply = { status: number; body: unknown } | "offline";

function setup(routes: Record<string, (body: never) => Reply | Promise<Reply>> = {}) {
  const calls: string[] = [];
  const all: Record<string, (body: never) => Reply | Promise<Reply>> = { "GET /api/account": () => ({ status: 200, body: { user: { name: "Ada" } } }), "POST /api/auth/signout": () => ({ status: 200, body: {} }), ...routes };
  const account = createAccount(async (path, init) => {
    const route = `${init.method} ${path}`;
    calls.push(route);
    const r = await all[route]!(JSON.parse((init.body as string) ?? "null") as never);
    if (r === "offline") throw new TypeError("offline");
    return Response.json(r.body, { status: r.status });
  });
  return { account, calls, all };
}

/** This browser's finished lessons, and an account that already has some. */
function progress(mine: string[], theirs: string[]) {
  const server = { lesson: theirs, down: false };
  const s = setup({
    "POST /api/progress": ({ lesson }: Finished) => {
      if (server.down) return "offline";
      server.lesson = [...new Set([...server.lesson, ...lesson])].sort();
      return { status: 200, body: { scenario: [], lesson: server.lesson } };
    },
  });
  const browser = { lesson: mine };
  s.account.follow({
    read: () => ({ scenario: [], lesson: browser.lesson }),
    add: (f) => void (browser.lesson = [...new Set([...browser.lesson, ...f.lesson])].sort()),
    clear: () => void (browser.lesson = []),
  });
  return { ...s, server, browser };
}
const posts = (calls: string[]) => calls.filter((c) => c === "POST /api/progress").length;

describe("progress", () => {
  it("signing in merges {a, b} and {b, c} into {a, b, c} on both sides", async () => {
    const { account, browser, server } = progress(["a", "b"], ["b", "c"]);
    await account.load();
    expect([browser.lesson, server.lesson]).toEqual([["a", "b", "c"], ["a", "b", "c"]]);
  });

  it("sends again only when something new is finished", async () => {
    const { account, browser, server, calls } = progress(["a"], []);
    await account.load();
    await account.sync();
    expect(posts(calls)).toBe(1);
    browser.lesson = ["a", "d"];
    await account.sync();
    expect([posts(calls), server.lesson]).toEqual([2, ["a", "d"]]);
  });

  it("sends nothing while signed out", async () => {
    const { account, calls, all } = progress(["a"], []);
    all["GET /api/account"] = () => ({ status: 200, body: { user: null } });
    await account.load();
    await account.sync();
    expect(calls).toEqual(["GET /api/account"]);
  });
});

describe("signing out", () => {
  it("saves the last progress, then clears it from this browser", async () => {
    const { account, browser, server } = progress(["a"], []);
    await account.load();
    browser.lesson = ["a", "z"];
    expect(await account.signOut(() => false)).toBe("done");
    expect([account.store.getState().user, browser.lesson, server.lesson]).toEqual([null, [], ["a", "z"]]);
  });

  it("asks when progress couldn't be saved: no stays signed in, yes signs out and keeps it here", async () => {
    const { account, browser, server } = progress(["a"], []);
    await account.load();
    browser.lesson = ["a", "z"];
    server.down = true;
    expect(await account.signOut(() => false)).toBe("cancelled");
    expect(account.store.getState().user).toEqual({ name: "Ada" });
    expect(await account.signOut(() => true)).toBe("done");
    expect([account.store.getState().user, browser.lesson]).toEqual([null, ["a", "z"]]);
  });

  it("clears nothing when the sign-out itself fails", async () => {
    const { account, browser, all } = progress(["a"], []);
    await account.load();
    all["POST /api/auth/signout"] = () => "offline";
    expect(await account.signOut(() => true)).toBe("failed");
    expect([account.store.getState().user, browser.lesson]).toEqual([{ name: "Ada" }, ["a"]]);
  });

  it("drops an answer that arrives after signing out", async () => {
    const { account, browser, all } = progress(["a"], []);
    await account.load();
    let answer = (_: Reply) => {};
    all["POST /api/progress"] = () => new Promise<Reply>((r) => (answer = r));
    browser.lesson = ["a", "b"];
    const late = account.sync();
    await new Promise((r) => setTimeout(r));
    browser.lesson = ["a"];
    await account.signOut(() => true);
    answer({ status: 200, body: { scenario: [], lesson: ["a", "b"] } });
    await late;
    expect(browser.lesson).toEqual([]);
  });
});

describe("the account", () => {
  it("stays hidden when there is no Worker or it isn't set up", async () => {
    for (const reply of ["offline", { status: 503, body: { error: "STORAGE_UNAVAILABLE" } }, { status: 404, body: "x" }] as const) {
      const { account } = setup({ "GET /api/account": () => reply });
      await account.load();
      expect(account.store.getState().user).toBeUndefined();
    }
  });

  it("becomes signed out when any call answers SIGNED_OUT", async () => {
    const { account } = setup({ "GET /api/designs": () => ({ status: 401, body: { error: "SIGNED_OUT" } }) });
    await account.load();
    expect(await account.call("GET", "/api/designs")).toEqual({ ok: false, code: "SIGNED_OUT" });
    expect(account.store.getState().user).toBeNull();
  });
});

describe("cloud designs", () => {
  const conflict = { status: 409, body: { error: "CONFLICT" } };
  const link = { id: 5, name: "Shop", revision: 3 };

  it("saves over the open design from its own revision, and moves to the new one", async () => {
    const sent: unknown[] = [];
    const { account } = setup({ "PUT /api/designs/5": (b) => (sent.push(b), { status: 200, body: { id: 5, name: "Shop", revision: 4 } }) });
    const cloud = createCloud(account.call);
    cloud.opened(link);
    expect(await cloud.save("{}")).toBe("saved");
    expect(sent).toEqual([{ revision: 3, document: "{}" }]);
    expect(cloud.store.getState().link).toEqual({ ...link, revision: 4 });
  });

  it("on a conflict changes nothing until told to replace, which uses the newest revision", async () => {
    const { account } = setup({
      "PUT /api/designs/5": ({ revision }: { revision: number }) => (revision === 7 ? { status: 200, body: { id: 5, name: "Shop", revision: 8 } } : conflict),
      "GET /api/designs": () => ({ status: 200, body: { designs: [{ id: 5, name: "Shop", revision: 7, updated: 0 }] } }),
    });
    const cloud = createCloud(account.call);
    cloud.opened(link);
    expect(await cloud.save("{}")).toBe("CONFLICT");
    expect(cloud.store.getState().link).toEqual(link);
    expect(await cloud.replace("{}")).toBe("saved");
    expect(cloud.store.getState().link?.revision).toBe(8);
  });

  it("forgets a design that is gone from the account, so the next save makes a new one", async () => {
    const { account } = setup({ "PUT /api/designs/5": () => ({ status: 404, body: { error: "NOT_FOUND" } }) });
    const cloud = createCloud(account.call);
    cloud.opened(link);
    expect(await cloud.save("{}")).toBe("NOT_FOUND");
    expect(cloud.store.getState().link).toBeNull();
  });

  it("doesn't tie a new pad to a save that was still on its way", async () => {
    let answer = (_: Reply) => {};
    const { account } = setup({ "POST /api/designs": () => new Promise<Reply>((r) => (answer = r)) });
    const cloud = createCloud(account.call);
    const saving = cloud.saveNew("Shop", "{}");
    await new Promise((r) => setTimeout(r));
    cloud.opened(null); // another design replaced the pad
    answer({ status: 200, body: { id: 6, name: "Shop", revision: 1 } });
    expect(await saving).toBe("saved");
    expect(cloud.store.getState().link).toBeNull();
  });

  it("deleting the open design unties the pad; deleting another doesn't", async () => {
    const ok = () => ({ status: 200, body: {} });
    const { account } = setup({ "DELETE /api/designs/5": ok, "DELETE /api/designs/6": ok });
    const cloud = createCloud(account.call);
    cloud.opened(link);
    await cloud.remove(6);
    expect(cloud.store.getState().link).toEqual(link);
    await cloud.remove(5);
    expect(cloud.store.getState().link).toBeNull();
  });

  it("reads a remembered link leniently", () => {
    expect(parseLink(JSON.stringify(link))).toEqual(link);
    for (const bad of [null, "", "{", "null", "[]", '{"id":"5","name":"Shop","revision":3}', '{"id":5}']) expect(parseLink(bad)).toBeNull();
  });
});
