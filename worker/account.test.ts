// D42(h): sign-in, sign-out and account deletion, with a fake GitHub and clock, and the real tables in SQLite.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { type AccountDeps, handleAccount } from "./account";

const SITE = "https://sandbox.sysdesign.workers.dev";
const NOON = Date.UTC(2026, 11, 24, 12);
const DAY = 86_400_000;

/** The part of D1 the Worker uses, over SQLite in memory. */
function fakeD1(sqlite: DatabaseSync) {
  const statement = (sql: string, args: (string | number)[] = []) => ({
    bind: (...a: (string | number)[]) => statement(sql, a),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    run: async () => sqlite.prepare(sql).run(...args),
    exec: () => sqlite.prepare(sql).run(...args),
  });
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (list: { exec(): unknown }[]) => {
      sqlite.exec("BEGIN");
      try {
        const done = list.map((s) => s.exec());
        sqlite.exec("COMMIT");
        return done;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("./migrations/0001_accounts.sql", import.meta.url), "utf8"));
  const seen = { clock: NOON, calls: [] as { url: string; init: RequestInit }[], logs: [] as unknown[] };
  const github = { person: { id: 7, login: "ada", name: "Ada L" as string | null, email: "ada@x.test" }, tokenReply: { access_token: "gho_secret" } as object, status: 200 };
  const deps: AccountDeps = {
    db: fakeD1(sqlite) as never,
    clientId: "client",
    clientSecret: "client-secret",
    now: () => seen.clock,
    fetch: async (url, init) => {
      seen.calls.push({ url, init });
      return Response.json(url.includes("access_token") ? github.tokenReply : github.person, { status: github.status });
    },
    log: (entry) => void seen.logs.push(entry),
  };
  const count = (table: string) => (sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { deps, seen, github, sqlite, count };
}
type Setup = ReturnType<typeof setup>;

const cookieOf = (r: Response, name: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
const pair = (cookie: string | undefined) => cookie?.split(";")[0] ?? "";
const get = (path: string, cookie = "", site = SITE) => new Request(site + path, { headers: { Cookie: cookie } });
const change = (method: string, path: string, cookie = "", origin: string | null = SITE) =>
  new Request(SITE + path, { method, headers: { Cookie: cookie, ...(origin ? { Origin: origin } : {}) } });

async function begin(s: Setup, site = SITE) {
  const r = await handleAccount(get("/api/auth/start", "", site), s.deps);
  return { r, to: new URL(r.headers.get("Location")!), cookie: pair(cookieOf(r, "__Host-signin")) };
}
async function signIn(s: Setup) {
  const { to, cookie } = await begin(s);
  const r = await handleAccount(get(`/api/auth/callback?code=c1&state=${to.searchParams.get("state")}`, cookie), s.deps);
  return { r, cookie: pair(cookieOf(r, "__Host-session")) };
}
const me = async (s: Setup, cookie: string) => (await handleAccount(get("/api/account", cookie), s.deps)).json();
const read = async (r: Response) => ({ status: r.status, body: await r.json() });
const SIGNED_OUT = { status: 401, body: { error: "SIGNED_OUT" } };

describe("starting", () => {
  it("sends the student to GitHub with state and PKCE, and asks for no permission", async () => {
    const { r, to, cookie } = await begin(setup());
    expect(r.status).toBe(302);
    expect(to.origin + to.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(to.searchParams.get("client_id")).toBe("client");
    expect(to.searchParams.get("redirect_uri")).toBe(`${SITE}/api/auth/callback`);
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
    expect(to.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(to.searchParams.has("scope")).toBe(false);
    expect(to.search).not.toContain(cookie.split(".")[1]); // the verifier stays in the browser's cookie
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=600"]) expect(cookieOf(r, "__Host-signin")).toContain(part);
  });

  it("works on localhost, and nowhere but the two known sites", async () => {
    const s = setup();
    expect((await begin(s, "http://localhost:8787")).to.searchParams.get("redirect_uri")).toBe("http://localhost:8787/api/auth/callback");
    expect((await handleAccount(get("/api/auth/start", "", "https://evil.test"), s.deps)).status).toBe(503);
  });
});

describe("coming back", () => {
  it("signs in: a hidden 30-day cookie, and only its hash in the database", async () => {
    const s = setup();
    const { r, cookie } = await signIn(s);
    expect([r.status, r.headers.get("Location")]).toEqual([302, `${SITE}/`]);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=2592000"]) expect(cookieOf(r, "__Host-session")).toContain(part);
    expect(cookieOf(r, "__Host-signin")).toContain("Max-Age=0");
    expect(await me(s, cookie)).toEqual({ user: { name: "Ada L" } });
    const stored = JSON.stringify([s.sqlite.prepare("SELECT * FROM users").all(), s.sqlite.prepare("SELECT * FROM sessions").all()]);
    for (const secret of [cookie.split("=")[1]!, "gho_secret", "ada@x.test"]) expect(stored).not.toContain(secret);
  });

  it("proves the sign-in to GitHub with the verifier that matches the challenge", async () => {
    const s = setup();
    const { to, cookie } = await begin(s);
    await handleAccount(get(`/api/auth/callback?code=c1&state=${to.searchParams.get("state")}`, cookie), s.deps);
    const sent = JSON.parse(s.seen.calls[0]!.init.body as string);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sent.code_verifier)));
    expect(Buffer.from(hash).toString("base64url")).toBe(to.searchParams.get("code_challenge"));
    expect(sent).toMatchObject({ client_id: "client", client_secret: "client-secret", code: "c1", redirect_uri: `${SITE}/api/auth/callback` });
  });

  it("uses the login when there is no name, and keeps one user per GitHub account", async () => {
    const s = setup();
    await signIn(s);
    s.github.person.name = null;
    expect(await me(s, (await signIn(s)).cookie)).toEqual({ user: { name: "ada" } });
    expect(s.count("users")).toBe(1);
  });

  it("makes no session for a wrong or missing state, or no cookie", async () => {
    const s = setup();
    const { to, cookie } = await begin(s);
    const state = to.searchParams.get("state")!;
    for (const [query, c] of [["code=c1&state=wrong", cookie], ["code=c1", cookie], ["code=c1&state=", "__Host-signin="], [`code=c1&state=${state}`, ""], [`state=${state}`, cookie]]) {
      const r = await handleAccount(get(`/api/auth/callback?${query}`, c), s.deps);
      expect(r.headers.get("Location"), query).toBe(`${SITE}/?signin=failed`);
      expect(cookieOf(r, "__Host-session")).toBeUndefined();
    }
    expect([s.count("sessions"), s.seen.calls.length]).toEqual([0, 0]);
  });

  it("must finish within 10 minutes", async () => {
    for (const [wait, sessions] of [[599_999, 1], [600_000, 0]] as const) {
      const s = setup();
      const { to, cookie } = await begin(s);
      s.seen.clock += wait;
      await handleAccount(get(`/api/auth/callback?code=c1&state=${to.searchParams.get("state")}`, cookie), s.deps);
      expect(s.count("sessions")).toBe(sessions);
    }
  });

  it("says cancelled when the student cancels, and failed when GitHub refuses", async () => {
    const s = setup();
    const cancelled = await handleAccount(get("/api/auth/callback?error=access_denied&state=x"), s.deps);
    expect(cancelled.headers.get("Location")).toBe(`${SITE}/?signin=cancelled`);
    s.github.tokenReply = { error: "bad_verification_code" };
    expect((await signIn(s)).r.headers.get("Location")).toBe(`${SITE}/?signin=failed`);
    s.github.tokenReply = { access_token: "gho_secret" };
    s.github.status = 500;
    expect((await signIn(s)).r.headers.get("Location")).toBe(`${SITE}/?signin=failed`);
    expect([s.count("users"), s.count("sessions")]).toEqual([0, 0]);
  });
});

describe("the session", () => {
  it("works at 30 days less a second and not at 30 days", async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    s.seen.clock = NOON + 30 * DAY - 1000;
    expect(await me(s, cookie)).toEqual({ user: { name: "Ada L" } });
    s.seen.clock = NOON + 30 * DAY;
    expect(await me(s, cookie)).toEqual({ user: null });
    expect(await read(await handleAccount(change("DELETE", "/api/account", cookie), s.deps))).toEqual(SIGNED_OUT);
  });

  it("is SIGNED_OUT with a missing or altered cookie", async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const altered = cookie.slice(0, -2) + (cookie.at(-2) === "A" ? "B" : "A") + cookie.at(-1);
    for (const c of ["", altered, "__Host-session="]) {
      expect(await read(await handleAccount(change("DELETE", "/api/account", c), s.deps))).toEqual(SIGNED_OUT);
    }
    expect(s.count("users")).toBe(1);
  });

  it("ends at sign-out, so a copied cookie is useless", async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const r = await handleAccount(change("POST", "/api/auth/signout", cookie), s.deps);
    expect(r.status).toBe(200);
    expect(cookieOf(r, "__Host-session")).toContain("Max-Age=0");
    expect(await me(s, cookie)).toEqual({ user: null });
  });

  it("clears out expired sessions at the next sign-in", async () => {
    const s = setup();
    await signIn(s);
    s.seen.clock += 30 * DAY;
    await signIn(s);
    expect(s.count("sessions")).toBe(1);
  });
});

describe("changes", () => {
  it("are refused from another origin, or with none", async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    for (const origin of ["https://evil.test", "null", null]) {
      for (const [method, path] of [["POST", "/api/auth/signout"], ["DELETE", "/api/account"]] as const) {
        expect((await handleAccount(change(method, path, cookie, origin), s.deps)).status).toBe(400);
      }
    }
    expect(await me(s, cookie)).toEqual({ user: { name: "Ada L" } });
  });

  it("deleting an account leaves none of its rows, on any computer, and nobody else's are touched", async () => {
    const s = setup();
    const first = await signIn(s);
    const second = await signIn(s);
    s.github.person = { id: 8, login: "bob", name: "Bob", email: "" };
    const bob = await signIn(s);
    expect((await handleAccount(change("DELETE", "/api/account", first.cookie), s.deps)).status).toBe(200);
    expect(await me(s, second.cookie)).toEqual({ user: null });
    expect(await me(s, bob.cookie)).toEqual({ user: { name: "Bob" } });
    expect([s.count("users"), s.count("sessions")]).toEqual([1, 1]);
  });
});

describe("when something is missing", () => {
  it("answers STORAGE_UNAVAILABLE without setup or when the database fails", async () => {
    const unavailable = { status: 503, body: { error: "STORAGE_UNAVAILABLE" } };
    expect(await read(await handleAccount(get("/api/account"), null))).toEqual(unavailable);
    const s = setup();
    const { cookie } = await signIn(s);
    s.sqlite.exec("DROP TABLE sessions");
    expect(await read(await handleAccount(get("/api/account", cookie), s.deps))).toEqual(unavailable);
    expect((await signIn(s)).r.headers.get("Location")).toBe(`${SITE}/?signin=failed`);
  });

  it("logs codes only: no name, token or cookie", async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    s.sqlite.exec("DROP TABLE sessions");
    await me(s, cookie);
    await signIn(s);
    expect(s.seen.logs).toEqual([{ event: "STORAGE_UNAVAILABLE" }, { event: "SIGNIN_FAILED" }]);
  });

  it("refuses an unknown route, and never lets an answer be cached", async () => {
    const s = setup();
    expect((await handleAccount(get("/api/auth/other"), s.deps)).status).toBe(400);
    expect((await handleAccount(get("/api/account"), s.deps)).headers.get("Cache-Control")).toBe("no-store");
  });
});
