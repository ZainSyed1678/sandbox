"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import type { AccountCode } from "../store/account";
import type { Listed } from "../store/cloud";
import { toDocument } from "../store/document";
import { cloud } from "../store/useAccount";
import { designStore } from "../store/useDesign";
import { group, item } from "./BarMenu";
import { useDocumentActions } from "./Persistence";
import { button } from "./TopBar";

const MAX_DESIGNS = 20;
const REASONS: Record<AccountCode, string> = {
  SIGNED_OUT: "You've been signed out. Sign in and try again.",
  NOT_FOUND: "It is no longer in your account.",
  CONFLICT: "The copy in your account is newer.",
  DESIGN_LIMIT: `Your account already has ${MAX_DESIGNS} designs, the most it can hold. Delete one under My designs first.`,
  SAVE_LIMIT: "You've reached today's 200 saves. Saving works again after 00:00 UTC; Export keeps a copy until then.",
  TOO_LARGE: "It is over 100 KB, the most a cloud design can be. Use Export to keep a copy.",
  UNAVAILABLE: "Your account couldn't be reached. Please try again.",
};
/** The top bar's colours: the dialogs are outside it, because a closed menu would hide them. */
const dialogStyle = "title-block m-auto w-[440px] max-w-[90vw] rounded-sheet border border-pencil bg-sheet p-5 text-ink backdrop:bg-black/50";
const text = () => JSON.stringify(toDocument(designStore.getState()));

/** D42e: Save and My designs, for a signed-in student. Saving only ever happens on a press. */
export function CloudDesigns({ close }: { close: () => void }) {
  const link = useStore(cloud.store, (s) => s.link);
  const { openCloud } = useDocumentActions();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [designs, setDesigns] = useState<Listed[] | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const conflict = useRef<HTMLDialogElement>(null);
  const mine = useRef<HTMLDialogElement>(null);

  const during = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const report = (result: "saved" | AccountCode) => {
    if (result === "saved") {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      return;
    }
    close(); // what went wrong is on the pad, or in the dialog
    if (result === "CONFLICT") conflict.current?.showModal();
    else designStore.getState().setProblem({ title: "Your design wasn't saved to your account. It is still on the pad.", errors: [REASONS[result]] });
  };
  const saveNew = async (question: string, suggested: string) => {
    const name = window.prompt(question, suggested)?.trim().slice(0, 80);
    if (name) report(await cloud.saveNew(name, text()));
  };
  const save = () =>
    during(async () => {
      if (!link) return saveNew("Save to your account as:", "My design");
      const result = await cloud.save(text());
      if (result === "NOT_FOUND") return saveNew(`“${link.name}” is no longer in your account. Save this design as:`, link.name);
      report(result);
    });

  const refresh = async () => {
    const r = await cloud.list();
    setDesigns(r.ok ? r.body.designs : null);
    setTrouble(r.ok ? null : REASONS[r.code]);
  };
  const show = () => {
    setDesigns(null);
    setTrouble(null);
    close();
    mine.current?.showModal();
    void refresh();
  };
  const open = (d: Listed) =>
    during(async () => {
      const r = await cloud.get(d.id);
      if (!r.ok) return setTrouble(`“${d.name}” couldn't be opened. ${REASONS[r.code]}`);
      const { id, name, revision, document } = r.body;
      const result = openCloud(name, document);
      if (result === "declined") return; // stay in the list
      if (result === "opened") cloud.opened({ id, name, revision });
      mine.current?.close();
    });
  const remove = (d: Listed) =>
    during(async () => {
      if (!window.confirm(`Delete “${d.name}” from your account? It can't be brought back.`)) return;
      const result = await cloud.remove(d.id);
      await refresh();
      if (result !== "done" && result !== "NOT_FOUND") setTrouble(`“${d.name}” wasn't deleted. ${REASONS[result]}`);
    });

  return (
    <>
      <div className={group}>
        <button type="button" disabled={busy} className={item} title={link ? `Save “${link.name}” to your account` : "Save this design to your account"} onClick={() => void save()}>
          <span aria-live="polite">{saved ? "Saved" : "Save"}</span>
        </button>
        <button type="button" className={item} onClick={show}>My designs</button>
      </div>

      {createPortal(<>
      <dialog ref={mine} aria-labelledby="my-designs" className={dialogStyle}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="my-designs" className="text-[16px] font-bold">My designs</h2>
          {designs && <p className="text-[13px] text-pencil">{designs.length} of {MAX_DESIGNS}</p>}
        </div>
        {trouble && <p role="alert" className="mt-3 text-[13px] text-hot">{trouble}</p>}
        {!designs && !trouble && <p role="status" className="mt-3 text-[13px] text-pencil">Loading…</p>}
        {designs?.length === 0 && <p className="mt-3 text-[13px]">Nothing saved yet. Close this and press Save to keep the design on your pad here.</p>}
        <ul className="mt-3 flex max-h-[50vh] flex-col overflow-auto">
          {designs?.map((d) => (
            <li key={d.id} className="flex items-center gap-2 border-t border-rule py-2">
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[14px]">{d.name}</b>
                <span className="text-[12px] text-pencil">
                  {new Date(d.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                  {d.id === link?.id && ", on your pad"}
                </span>
              </span>
              <button type="button" disabled={busy} aria-label={`Open ${d.name}`} className={button} onClick={() => void open(d)}>Open</button>
              <button type="button" disabled={busy} aria-label={`Delete ${d.name}`} className={button.replace("text-ink", "text-hot")} onClick={() => void remove(d)}>Delete</button>
            </li>
          ))}
        </ul>
        <button type="button" className={`${button} mt-4`} onClick={() => mine.current?.close()}>Close</button>
      </dialog>

      <dialog ref={conflict} aria-labelledby="newer-copy" className={dialogStyle}>
        <h2 id="newer-copy" className="text-[16px] font-bold">Your account has a newer copy</h2>
        <p className="mt-2 text-[13px]">“{link?.name}” was saved from somewhere else after you opened it here. Nothing has been changed.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            className={button}
            onClick={() => {
              conflict.current?.close();
              void during(() => saveNew("Save to your account as:", `${link?.name ?? "My design"} (copy)`));
            }}
          >
            Save as a new design
          </button>
          <button
            type="button"
            className={button.replace("text-ink", "text-hot")}
            onClick={() => {
              conflict.current?.close();
              void during(async () => report(await cloud.replace(text())));
            }}
          >
            Replace the newer copy
          </button>
          <button type="button" className={button} onClick={() => conflict.current?.close()}>Cancel</button>
        </div>
      </dialog>
      </>, document.body)}
    </>
  );
}
