"use client";

import type { CheckName, CheckResult } from "../agents/checks";
import { MAX_DESCRIPTION, readForm } from "../agents/store";
import { draftStore, useDraft } from "../agents/useDraft";
import { toDocument } from "../store/document";
import { designStore } from "../store/useDesign";
import type { TutorCode } from "../tutor/api";
import { CHECK_BOX_ID, tutorIsSetUp } from "../tutor/botCheck";
import { useState } from "react";
import { useDocumentActions } from "./Persistence";

const secondary = "h-[30px] rounded-sheet border border-pencil bg-sheet px-3 text-[13px] font-semibold text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-50";
const primary = "h-[30px] rounded-sheet bg-pen px-3 text-[13px] font-semibold text-on-pen hover:bg-pen-deep disabled:cursor-not-allowed disabled:opacity-50";
const field = "rounded-sheet border border-pencil bg-sheet px-2 py-1 hover:border-ink";

const CALLS = 4; // D38(d): one draft and 3 repairs

const NAMES: Record<CheckName, string> = {
  loads: "Opens",
  works: "At least 99% of requests succeed",
  keepsUp: "Every queue keeps up",
  noSpof: "No single point of failure",
  budget: "Within the budget",
  notOversized: "Nothing bigger than it needs to be",
};

/** D34e, as the tutor says them, about drafting. */
const ERRORS: Record<TutorCode, string> = {
  BAD_REQUEST: "The AI couldn't read the request. Try wording the description differently.",
  TOO_LARGE: "The conversation grew too long. Try again.",
  BOT_CHECK_FAILED: "The check that you're a person didn't pass. An ad blocker can cause this. Try again.",
  SESSION_EXPIRED: "This visit's AI session ended. Try again.",
  PERSON_LIMIT: "That's all your AI calls for today. The limit starts again at midnight UTC.",
  QUOTA_USED: "The AI has used up today's free quota. It comes back at midnight UTC.",
  AI_UNAVAILABLE: "The AI isn't answering right now. Try again in a minute.",
  NOT_SET_UP: "AI drafting isn't switched on for this site yet.",
  STOPPED: "Stopped. Nothing changed.",
};

function Checks({ checks }: { checks: CheckResult[] }) {
  return (
    <ul aria-label="Checks" className="mt-2">
      {checks.map((c) => (
        <li key={c.name} className="flex gap-2 py-0.5">
          <span aria-hidden className={`w-4 flex-none font-semibold ${c.state === "pass" ? "text-pen" : c.state === "fail" ? "text-hot" : "text-pencil"}`}>
            {c.state === "pass" ? "✓" : c.state === "fail" ? "✗" : "–"}
          </span>
          <span>
            <span className="block text-[13px] leading-5">
              <span className="sr-only">{c.state === "pass" ? "Passed: " : c.state === "fail" ? "Failed: " : "Not checked: "}</span>
              {NAMES[c.name]}
            </span>
            <span className="block font-figures text-[12px] leading-4 text-pencil">{c.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** D38(a, e): describe an app; the AI drafts it, code checks it; the draft opens read-only to use or put back. */
export function DraftPanel() {
  const { open, fields, call, result, error, kept } = useDraft((s) => s);
  const { showDraft, acceptDraft, keepMine } = useDocumentActions();
  const [errors, setErrors] = useState<string[]>([]);
  if (!open) return null;
  const { setFields, start, stop, toggle } = draftStore.getState();
  const off = tutorIsSetUp() ? null : ERRORS.NOT_SET_UP;

  const draft = async () => {
    const read = readForm(fields);
    setErrors(read.ok ? [] : read.errors);
    if (!read.ok || off) return;
    const doc = await start(read.description, read.wanted, toDocument(designStore.getState()));
    if (doc) showDraft(doc);
  };

  const best = result?.best ?? null;
  return (
    <section aria-label="Draft a design" className="ml-auto w-[440px] max-w-full rounded-sheet border border-pencil bg-pad-raised px-4 py-3 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold">Draft a design</h2>
        {!kept && <button type="button" className={`${secondary} h-[26px] px-2`} onClick={toggle} aria-label="Close Draft a design">Close</button>}
      </div>

      {kept && best ? (
        <div role="status">
          <p className="mt-1 text-[13px]">
            {result?.passed ? "A draft that passes the engine's checks." : `No draft passed every check in ${result?.calls ?? CALLS} tries. This is the closest one.`} It&apos;s open read-only; your design is kept.
          </p>
          <Checks checks={best.checks} />
          {best.steps.length > 0 && (
            <p className="mt-2 text-[12px] leading-4 text-pencil">
              <span className="font-semibold">Sized by the engine:</span> {best.steps.join(", ")}.
            </p>
          )}
          {best.warnings.length > 0 && (
            <p className="mt-2 text-[13px]">
              <span className="font-semibold">Warning:</span> {best.warnings.join(" ")} Users still succeed when a queue holds these calls, but the refused work is never done.
            </p>
          )}
          {result?.stopped && <p className="mt-2 text-[13px]">{ERRORS[result.stopped]}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" className={primary} onClick={acceptDraft}>Use this design</button>
            <button type="button" className={secondary} onClick={keepMine}>Keep mine</button>
          </div>
        </div>
      ) : (
        <form
          className="mt-1"
          onSubmit={(e) => {
            e.preventDefault();
            void draft();
          }}
        >
          <p className="text-[12px] leading-4 text-pencil">
            An AI picks the parts; the engine sizes and checks them. Your description and the numbers are sent to Cloudflare, or to Groq when Cloudflare&apos;s daily quota is used; this site doesn&apos;t store them.
          </p>
          <fieldset disabled={call !== null} className="mt-2 flex flex-col gap-2">
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              What the app does
              <textarea
                rows={2}
                maxLength={MAX_DESCRIPTION}
                value={fields.description}
                placeholder="A photo-sharing app where people mostly browse"
                className={`${field} resize-none font-normal placeholder:text-pencil`}
                onChange={(e) => setFields({ description: e.currentTarget.value })}
              />
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-[13px] font-semibold">
                Users
                <input inputMode="numeric" value={fields.users} className={`${field} w-[110px] text-right font-figures`} onChange={(e) => setFields({ users: e.currentTarget.value })} />
              </label>
              <label className="flex flex-col gap-1 text-[13px] font-semibold">
                Budget, $ a month
                <input inputMode="decimal" value={fields.budget} placeholder="none" className={`${field} w-[110px] text-right font-figures placeholder:text-pencil`} onChange={(e) => setFields({ budget: e.currentTarget.value })} />
              </label>
              <label className="flex h-[30px] items-center gap-2 text-[13px] font-semibold">
                <input type="checkbox" checked={fields.highAvailability} className="accent-pen" onChange={(e) => setFields({ highAvailability: e.currentTarget.checked })} />
                High availability
              </label>
            </div>
          </fieldset>
          <p className="mt-1 text-[12px] leading-4 text-pencil">Traffic is fixed: each user sends 6 requests a minute, 80% of them reads.</p>

          {errors.length > 0 && (
            <ul role="alert" className="mt-2 text-[13px] text-hot">
              {errors.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}
          <div aria-live="polite" className="mt-2 text-[13px]">
            {call !== null && <p>Checking draft {call} of {CALLS}…</p>}
            {call === null && error && <p>{ERRORS[error]}</p>}
            {call === null && !error && result && !result.best && (
              <p>{result.stopped ? ERRORS[result.stopped] : `Couldn't draft a design that opens. ${result.problem ?? ""} Nothing changed.`}</p>
            )}
            {off && <p>{off}</p>}
          </div>
          <div id={CHECK_BOX_ID} />
          <div className="mt-3 flex gap-2">
            {call !== null ? (
              <button type="button" className={secondary} onClick={stop}>Stop</button>
            ) : (
              <button type="submit" className={primary} disabled={off !== null}>Draft it</button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
