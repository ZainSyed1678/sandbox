"use client";

import { useEffect, useRef, useState } from "react";
import { designStore } from "../store/useDesign";
import { button } from "./TopBar";

const problem = (title: string) => designStore.getState().setProblem({ title, errors: [] });
const SIGNIN_PROBLEMS: Record<string, string> = {
  cancelled: "Sign-in was cancelled. Everything still works without an account.",
  failed: "GitHub sign-in didn't finish. Please try again.",
};

/** After a sign-in that didn't finish, the Worker returns here with ?signin=…; say so once and tidy the address. */
function reportSignIn() {
  const url = new URL(window.location.href);
  const text = SIGNIN_PROBLEMS[url.searchParams.get("signin") ?? ""];
  if (!text) return;
  url.searchParams.delete("signin");
  window.history.replaceState(null, "", url);
  problem(text);
}

/** D42: optional GitHub sign-in. Hidden until the Worker answers that accounts are set up. */
export function Account() {
  // undefined: no accounts here, or not known yet. null: signed out.
  const [user, setUser] = useState<{ name: string } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    reportSignIn();
    fetch("/api/account")
      .then(async (r) => r.ok && setUser(((await r.json()) as { user: { name: string } | null }).user))
      .catch(() => {}); // offline, or no Worker here: the button stays hidden
  }, []);

  if (user === undefined) return null;
  if (user === null) {
    return (
      <a href="/api/auth/start" title="Sign in with GitHub. Optional: everything works without an account." className={`${button} flex items-center`}>
        Sign in
      </a>
    );
  }

  const change = async (method: string, path: string, failed: string) => {
    setBusy(true);
    const r = await fetch(path, { method }).catch(() => null);
    setBusy(false);
    // 401: the session had already ended, so the student is signed out either way.
    if (r?.ok || r?.status === 401) setUser(null);
    if (!r?.ok) problem(r?.status === 401 ? "You were already signed out. Sign in again to delete your account." : failed);
  };
  const deleteAccount = () => {
    if (!window.confirm("Delete your account? Everything it holds is removed and can't be brought back. The design in this browser stays.")) return;
    void change("DELETE", "/api/account", "Your account couldn't be deleted. Please try again.");
  };

  return (
    <details
      ref={menu}
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !menu.current?.open) return;
        menu.current.open = false;
        menu.current.querySelector("summary")?.focus();
      }}
      onBlur={(e) => {
        if (menu.current && !menu.current.contains(e.relatedTarget)) menu.current.open = false;
      }}
    >
      <summary aria-label={`Account: ${user.name}`} className={`${button} flex cursor-pointer list-none items-center`}>
        <span className="max-w-[110px] truncate">{user.name}</span>
      </summary>
      {/* Focusable, so a click on the text doesn't count as leaving the menu. */}
      <div tabIndex={-1} className="absolute right-0 top-[34px] z-50 flex w-[230px] flex-col gap-2 rounded-sheet border border-pencil bg-sheet p-3 text-[13px] text-ink">
        <p>Signed in with GitHub. Your account holds only your GitHub id and public name.</p>
        <button type="button" disabled={busy} className={button} onClick={() => void change("POST", "/api/auth/signout", "You couldn't be signed out. Please try again.")}>
          Sign out
        </button>
        <button type="button" disabled={busy} className={button.replace("text-ink", "text-hot")} onClick={deleteAccount}>
          Delete my account
        </button>
      </div>
    </details>
  );
}
