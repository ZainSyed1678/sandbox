"use client";

import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { account, cloud } from "../store/useAccount";
import { designStore } from "../store/useDesign";
import { CloudDesigns } from "./CloudDesigns";
import { group, item } from "./BarMenu";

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

/** D42: optional GitHub sign-in, as the last groups of the menu (D43). Hidden until the Worker answers that accounts are set up. */
export function Account({ close }: { close: () => void }) {
  const user = useStore(account.store, (s) => s.user);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    reportSignIn();
    void account.load(); // offline, or no Worker here: the button stays hidden
  }, []);

  if (user === undefined) return null;
  if (user === null) {
    return (
      <div className={group}>
        <a href="/api/auth/start" title="Sign in with GitHub to keep designs and progress in an account. Optional: everything else works without one." className={item}>
          Sign in
        </a>
      </div>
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
      <CloudDesigns close={close} />
      <div className={group}>
        <p className="truncate px-2 pt-1 text-[13px] font-semibold">{user.name}</p>
        <p className="px-2 pb-1 text-[12px] leading-4 text-pencil">Signed in with GitHub. Your account holds your GitHub id and public name, the designs you save, and what you have finished.</p>
        <button type="button" disabled={busy} className={item} onClick={() => { close(); void signOut(); }}>
          Sign out
        </button>
        <button type="button" disabled={busy} className={item.replace("text-ink", "text-hot")} onClick={() => { close(); void deleteAccount(); }}>
          Delete my account
        </button>
      </div>
    </>
  );
}
