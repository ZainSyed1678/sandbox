"use client";

import { useEffect, useRef, useState } from "react";
import { designStore, useDesign } from "../store/useDesign";
import { TEMPLATES } from "../templates";
import { SCENARIOS } from "../scenarios";
import { useScenario } from "../store/useScenario";
import { countText } from "../store/lessonProgress";
import { draftOffered } from "../agents/store";
import { draftStore, useDraft } from "../agents/useDraft";
import { Account } from "./Account";
import { useDocumentActions } from "./Persistence";
import { ThemeToggle } from "./ThemeToggle";
import { button } from "./TopBar";

export const item = "flex min-h-8 w-full cursor-pointer items-center justify-between rounded-sheet px-2 text-left text-[13px] font-semibold text-ink hover:bg-pen-soft disabled:cursor-default disabled:opacity-60";
export const group = "flex flex-col border-t border-rule pt-1.5 mt-1.5";

/** D43: every action of the top bar in one menu at its left. Its parts stay mounted while it is closed, so the account still loads. */
export function BarMenu() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const readOnly = useDesign((s) => s.readOnly);
  const finished = useScenario((s) => s.finished);
  const offered = useScenario((s) => draftOffered(s.active));
  const drafting = useDraft((s) => s.open);
  const { exportDesign, importFile, newDesign, openTemplate, openScenario, shareLink } = useDocumentActions();

  /** Focus goes back to the button first, so whatever opens next returns it there. */
  const close = () => {
    toggle.current?.focus();
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true); // capture: the pad keeps its own presses to itself
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") close();
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button ref={toggle} type="button" aria-expanded={open} aria-controls="bar-menu" className={`${button} flex items-center gap-2 ${open ? "border-pen bg-pen-soft" : ""}`} onClick={() => setOpen(!open)}>
        <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M1 2.5h12M1 7h12M1 11.5h12" /></svg>
        Menu
      </button>
      <div id="bar-menu" hidden={!open} className="absolute left-0 top-[36px] z-50 max-h-[calc(100dvh-64px)] w-[250px] overflow-auto rounded-sheet border border-pencil bg-sheet p-2 shadow-lg">
        {offered && (
          <button type="button" aria-pressed={drafting} title="Describe an app; an AI drafts a design and the engine checks it" className={item} onClick={() => { close(); draftStore.getState().toggle(); }}>
            Draft a design {drafting && <span aria-hidden>✓</span>}
          </button>
        )}
        <button type="button" className={item} title="Start a new, empty design" onClick={() => { close(); newDesign(); }}>New design</button>
        <select
          aria-label="Open a template or scenario"
          className={`${button} my-1 w-full`}
          value=""
          onChange={(e) => {
            const [kind, id] = e.currentTarget.value.split(":");
            const template = kind === "t" && TEMPLATES.find((t) => t.id === id);
            const scenario = kind === "s" && SCENARIOS.find((s) => s.id === id);
            close();
            if (template) openTemplate(template);
            if (scenario) openScenario(scenario);
          }}
        >
          <option value="" disabled>Open a template or scenario…</option>
          <optgroup label="Templates">
            {TEMPLATES.map((t) => (
              <option key={t.id} value={`t:${t.id}`}>{t.title}: {t.lesson}</option>
            ))}
          </optgroup>
          <optgroup label={`Scenarios (${countText(finished, SCENARIOS.map((s) => s.id))})`}>
            {SCENARIOS.map((s) => (
              <option key={s.id} value={`s:${s.id}`}>
                {finished.includes(s.id) ? "✓ " : ""}{s.title} ({s.kind === "guided" ? "guided build" : "challenge"}){finished.includes(s.id) ? ", finished" : ""}
              </option>
            ))}
          </optgroup>
        </select>

        <div className={group}>
          <label className={`${item} focus-within:outline-2 focus-within:outline-pen`}>
            Import a file
            <input
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = ""; // the same file can be picked again
                close();
                if (file) void importFile(file);
              }}
            />
          </label>
          <button type="button" className={item} onClick={() => { close(); exportDesign(); }}>Export to a file</button>
          <button
            type="button"
            className={item}
            title="Copy a link that opens this design, read-only"
            onClick={async () => {
              if (!(await shareLink())) return close(); // the reason is on the pad
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            <span aria-live="polite">{copied ? "Link copied" : "Copy share link"}</span>
          </button>
        </div>

        <div className={group}>
          <button
            type="button"
            aria-pressed={readOnly}
            title={readOnly ? "Editing is locked. Users and failures still work." : "Lock editing: users and failures still work"}
            className={item}
            onClick={() => designStore.getState().setReadOnly(!readOnly)}
          >
            Read-only {readOnly && <span aria-hidden>✓</span>}
          </button>
          <div className="flex min-h-8 items-center justify-between pl-2 text-[13px] font-semibold">
            <span aria-hidden>Dark mode</span>
            <ThemeToggle />
          </div>
        </div>

        <Account close={close} />
      </div>
    </div>
  );
}
