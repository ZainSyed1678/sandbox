// D42: optional accounts. GitHub sign-in, sign-out and account deletion. The database, clock and GitHub come in through AccountDeps.
import { z } from "zod";
import { type LogEntry, Refusal, refuse } from "./handler";
import { handleSaves } from "./saves";

/** The only sites a sign-in may return to. Anything else has no accounts. */
const SITES = ["https://sandbox.sysdesign.workers.dev", "http://localhost:8787"];
const SESSION_S = 30 * 24 * 3600;
const SIGNIN_S = 600;
// `__Host-`: the browser only accepts it from this exact site, over a secure connection.
const SESSION = "__Host-session";
const SIGNIN = "__Host-signin";

export interface AccountDeps {
  db: D1Database;
  clientId: string;
  clientSecret: string;
  now(): number;
  fetch(url: string, init: RequestInit): Promise<Response>;
  log(entry: LogEntry): void;
}

const Token = z.object({ access_token: z.string().min(1) });
const Person = z.object({ id: z.number().int(), login: z.string().min(1), name: z.string().nullish() });

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async (text: string) => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

const setCookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (request: Request, name: string) =>
  (request.headers.get("Cookie") ?? "").split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";

function reply(body: object, cookie?: string): Response {
  return Response.json(body, { headers: { "Cache-Control": "no-store", ...(cookie ? { "Set-Cookie": cookie } : {}) } });
}
function redirect(to: string, ...cookies: string[]): Response {
  const headers = new Headers({ Location: to, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

const returnAddress = (site: string) => `${site}/api/auth/callback`;

/** Nothing is stored here: the state and the PKCE verifier wait in the student's own cookie. */
async function start(site: string, deps: AccountDeps): Promise<Response> {
  const state = random();
  const verifier = random();
  const to = new URL("https://github.com/login/oauth/authorize");
  to.search = String(
    new URLSearchParams({ client_id: deps.clientId, redirect_uri: returnAddress(site), state, code_challenge: await sha256(verifier), code_challenge_method: "S256" }),
  );
  return redirect(to.href, setCookie(SIGNIN, `${state}.${verifier}.${deps.now()}`, SIGNIN_S));
}

/** Who GitHub says this is. Its token is used once, here, and never stored. */
async function askGitHub(code: string, verifier: string, site: string, deps: AccountDeps) {
  const call = async (url: string, init: RequestInit) => {
    const r = await deps.fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error("GitHub refused");
    return r.json();
  };
  const { access_token } = Token.parse(
    await call("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: deps.clientId, client_secret: deps.clientSecret, code, redirect_uri: returnAddress(site), code_verifier: verifier }),
    }),
  );
  const person = Person.parse(
    await call("https://api.github.com/user", {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${access_token}`, "User-Agent": "sandbox-worker" },
    }),
  );
  return { id: String(person.id), name: (person.name || person.login).slice(0, 100) };
}

async function finish(request: Request, site: string, deps: AccountDeps): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const forget = setCookie(SIGNIN, "", 0);
  if (query.get("error") === "access_denied") return redirect(`${site}/?signin=cancelled`, forget);
  try {
    const code = query.get("code");
    const [state, verifier, startedAt] = readCookie(request, SIGNIN).split(".");
    const now = deps.now();
    // The state proves this browser started the sign-in, so nobody can sign a student in to someone else's account.
    if (!code || !state || !verifier || state !== query.get("state") || !(now - Number(startedAt) < SIGNIN_S * 1000)) throw new Error("not ours");
    const person = await askGitHub(code, verifier, site, deps);
    const user = await deps.db
      .prepare(
        "INSERT INTO users (provider, provider_id, name, created) VALUES ('github', ?, ?, ?) ON CONFLICT (provider, provider_id) DO UPDATE SET name = excluded.name RETURNING id",
      )
      .bind(person.id, person.name, now)
      .first<{ id: number }>();
    const token = random();
    await deps.db.batch([
      deps.db.prepare("DELETE FROM sessions WHERE expires <= ?").bind(now),
      deps.db.prepare("INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)").bind(await sha256(token), user!.id, now + SESSION_S * 1000),
    ]);
    return redirect(`${site}/`, forget, setCookie(SESSION, token, SESSION_S));
  } catch {
    // Only the code: the error's text could hold a name or a token.
    deps.log({ event: "SIGNIN_FAILED" });
    return redirect(`${site}/?signin=failed`, forget);
  }
}

async function currentUser(request: Request, deps: AccountDeps) {
  const token = readCookie(request, SESSION);
  if (!token) return null;
  return deps.db
    .prepare("SELECT users.id, users.name FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires > ?")
    .bind(await sha256(token), deps.now())
    .first<{ id: number; name: string }>();
}

/** `deps` is null when the GitHub keys or the database aren't set up. */
export async function handleAccount(request: Request, deps: AccountDeps | null): Promise<Response> {
  try {
    const url = new URL(request.url);
    const site = SITES.find((s) => s === url.origin);
    if (!deps || !site) throw new Refusal("STORAGE_UNAVAILABLE");
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /api/auth/start") return await start(site, deps);
    if (route === "GET /api/auth/callback") return await finish(request, site, deps);
    if (route === "GET /api/account") {
      const user = await currentUser(request, deps);
      return reply({ user: user && { name: user.name } });
    }

    // A change must come from the site's own pages.
    if (request.method !== "GET" && request.headers.get("Origin") !== site) throw new Refusal("BAD_REQUEST");
    if (route === "POST /api/auth/signout") {
      await deps.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(readCookie(request, SESSION))).run();
      return reply({}, setCookie(SESSION, "", 0));
    }
    // Everything below belongs to somebody.
    const user = await currentUser(request, deps);
    if (!user) throw new Refusal("SIGNED_OUT");
    if (route === "DELETE /api/account") {
      // Every table that belongs to a user is ON DELETE CASCADE, so this one statement removes it all.
      await deps.db.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
      return reply({}, setCookie(SESSION, "", 0));
    }
    return reply(await handleSaves(route, request, deps.db, user.id, deps.now()));
  } catch (e) {
    if (e instanceof Refusal) return refuse(e.code);
    deps?.log({ event: "STORAGE_UNAVAILABLE" });
    return refuse("STORAGE_UNAVAILABLE");
  }
}
