"use client";

import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { account, cloud } from "../store/useAccount";
import { designStore } from "../store/useDesign";
import { CloudDesigns } from "./CloudDesigns";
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
  const user = useStore(account.store, (s) => s.user);
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    reportSignIn();
    void account.load(); // offline, or no Worker here: the button stays hidden
  }, []);

  if (user === undefined) return null;
  if (user === null) {
    return (
      <a href="/api/auth/start" title="Sign in with GitHub to keep designs and progress in an account. Optional: everything else works without one." className={`${button} flex items-center`}>
        Sign in
      </a>
    );
  }

  const signOut = async () => {
    setBusy(true);
    const result = await account.signOut(() => window.confirm("Your latest progress couldn't be saved to your account. Sign out anyway? It stays in this browser, where the next person can see it."));
    setBusy(false);
    if (result === "done") cloud.opened(null);
    if (result === "failed") problem("You couldn't be signed out. Please try again.");
  };
  const deleteAccount = async () => {
    if (!window.confirm("Delete your account? Every design and all progress saved in it is removed and can't be brought back. What is in this browser stays.")) return;
    setBusy(true);
    const result = await account.deleteAccount();
    setBusy(false);
    if (result === "done") cloud.opened(null);
    else problem(result === "SIGNED_OUT" ? "You had been signed out. Sign in again to delete your account." : "Your account couldn't be deleted. Please try again.");
  };

  return (
    <>
      <CloudDesigns />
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
          <p>Signed in with GitHub. Your account holds your GitHub id and public name, the designs you save, and what you have finished.</p>
          <button type="button" disabled={busy} className={button} onClick={() => void signOut()}>
            Sign out
          </button>
          <button type="button" disabled={busy} className={button.replace("text-ink", "text-hot")} onClick={() => void deleteAccount()}>
            Delete my account
          </button>
        </div>
      </details>
    </>
  );
}
