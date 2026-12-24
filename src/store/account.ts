// D42: the browser's side of accounts: who is signed in, and progress that follows them. Cloud designs are in cloud.ts.
import { createStore } from "zustand/vanilla";

export interface Finished {
  scenario: string[];
  lesson: string[];
}
/** The progress the open page keeps in this browser. */
export interface ProgressSource {
  read(): Finished;
  add(finished: Finished): void;
  clear(): void;
}

const CODES = ["SIGNED_OUT", "NOT_FOUND", "CONFLICT", "DESIGN_LIMIT", "SAVE_LIMIT", "TOO_LARGE"] as const;
/** The Worker's codes (D42g) that the page treats differently; everything else is UNAVAILABLE. */
export type AccountCode = (typeof CODES)[number] | "UNAVAILABLE";
export type Answer<T> = { ok: true; body: T } | { ok: false; code: AccountCode };
export type Call = <T>(method: string, path: string, body?: object) => Promise<Answer<T>>;

type Fetcher = (path: string, init: RequestInit) => Promise<Response>;

export function createAccount(fetcher: Fetcher = (path, init) => fetch(path, init)) {
  /** undefined: no accounts here, or not known yet. null: signed out. */
  const store = createStore<{ user: { name: string } | null | undefined }>()(() => ({ user: undefined }));
  let source: ProgressSource | null = null;
  /** What the account is known to have. */
  let theirs: Finished | null = null;

  const signedOut = () => {
    theirs = null;
    store.setState({ user: null });
  };

  const call: Call = async <T>(method: string, path: string, body?: object): Promise<Answer<T>> => {
    try {
      const r = await fetcher(path, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
      const json = (await r.json()) as unknown;
      if (r.ok) return { ok: true, body: json as T };
      const code = CODES.find((c) => c === (json as { error?: string } | null)?.error) ?? "UNAVAILABLE";
      if (code === "SIGNED_OUT") signedOut();
      return { ok: false, code };
    } catch {
      return { ok: false, code: "UNAVAILABLE" }; // offline, or not our Worker answering
    }
  };

  /** Finished here, but not known to be in the account. */
  const unsaved = () => {
    const mine = source?.read();
    return !!mine && (["scenario", "lesson"] as const).some((kind) => mine[kind].some((id) => !theirs?.[kind].includes(id)));
  };

  /** Progress is only ever added, so sending it twice or out of order does no harm. */
  async function sync() {
    if (!store.getState().user || !source || (theirs && !unsaved())) return;
    const r = await call<Finished>("POST", "/api/progress", source.read());
    if (!r.ok || !store.getState().user) return; // signed out meanwhile: this browser may have been cleared
    theirs = r.body;
    source.add(r.body);
  }

  return {
    store,
    call,
    sync,
    async load() {
      const r = await call<{ user: { name: string } | null }>("GET", "/api/account");
      if (!r.ok) return;
      store.setState({ user: r.body.user });
      await sync();
    },
    follow(next: ProgressSource | null) {
      source = next;
      void sync();
    },
    /** D42f: progress leaves this browser once the account has it. If it doesn't, `leaveUnsaved` asks, and a yes keeps it here. */
    async signOut(leaveUnsaved: () => boolean): Promise<"done" | "cancelled" | "failed"> {
      await sync();
      const kept = unsaved();
      if (kept && !leaveUnsaved()) return "cancelled";
      const r = await call("POST", "/api/auth/signout");
      if (!r.ok) return "failed";
      signedOut();
      if (!kept) source?.clear();
      return "done";
    },
    async deleteAccount(): Promise<"done" | AccountCode> {
      const r = await call("DELETE", "/api/account");
      if (!r.ok) return r.code;
      signedOut();
      return "done";
    },
  };
}
