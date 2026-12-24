"use client";

import { useState } from "react";
import { designStore, useAnalysis, useDesign } from "../store/useDesign";
import { latencyText, num, share, total, usd } from "./describe";
import { NumberInput } from "./Inspector";
import { useDocumentActions } from "./Persistence";
import { TEMPLATES } from "../templates";
import { SCENARIOS } from "../scenarios";
import { Account } from "./Account";
import { ThemeToggle } from "./ThemeToggle";
import { useScenario } from "../store/useScenario";
import { countText } from "../store/lessonProgress";
import { draftOffered } from "../agents/store";
import { draftStore, useDraft } from "../agents/useDraft";

/** 1,234 ⇒ 1,200: two significant figures, so the slider lands on round numbers. */
const nice = (x: number) => {
  const p = 10 ** (Math.floor(Math.log10(x)) - 1);
  return Math.round(x / p) * p;
};
const setUsers = (totalUsers: number) => designStore.getState().setUsers(totalUsers);

export const button = "h-[30px] whitespace-nowrap rounded-sheet border border-pencil bg-sheet px-2 text-[13px] font-semibold text-ink hover:border-ink";

/** Scenario bar: users (log slider from 100 to 10 million, plus an exact box), the design file actions, and the three headline results. Below about 1,400px the actions wrap to a second row. */
export function TopBar() {
  const users = useDesign((s) => s.settings.totalUsers);
  const readOnly = useDesign((s) => s.readOnly);
  const { result } = useAnalysis();
  const r = result.status === "invalid" ? null : result;
  const demand = r ? Object.values(r.clients).reduce((s, c) => s + total(c.demand), 0) : null;
  const s = r?.overall.successCombined ?? null;
  const latency = r ? latencyText(r.overall) : "n/a";
  const { exportDesign, importFile, newDesign, openTemplate, openScenario, shareLink } = useDocumentActions();
  const finished = useScenario((s) => s.finished);
  const offered = useScenario((s) => draftOffered(s.active));
  const drafting = useDraft((s) => s.open);
  const [copied, setCopied] = useState(false);

  return (
    <header className="title-block flex min-w-0 items-stretch border-b border-rule bg-pad-raised">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-1.5">
        <div className="whitespace-nowrap">
          <h1 className="text-[16px] font-bold leading-5">System Design Sandbox</h1>
          <p className="flex gap-3 text-[13px] font-semibold leading-5 text-pen">
            <a href="/learn" className="underline-offset-2 hover:underline">Learn</a>
            <a href="/tour" className="underline-offset-2 hover:underline">How it works</a>
          </p>
        </div>
        <div className="flex items-center gap-2 whitespace-nowrap text-[12px] text-pencil">
          <label htmlFor="users-slider">Users</label>
          <span className="flex w-[104px] flex-col">
            <input
              id="users-slider"
              type="range"
              min={2}
              max={7}
              step={0.01}
              value={Math.log10(Math.max(users, 100))}
              aria-valuetext={`${num(users)} users`}
              onChange={(e) => setUsers(nice(10 ** e.currentTarget.valueAsNumber))}
              className="w-full accent-pen"
            />
            {demand !== null && <span className="fig text-ink">= {num(demand)} req/s</span>}
          </span>
          <NumberInput
            value={users}
            min={0}
            step={1000}
            label="Users, exact number"
            onChange={(v) => setUsers(Math.round(v))}
            className="no-spin h-[30px] w-[88px] rounded-sheet border border-pencil bg-sheet px-2 text-right font-figures text-[14px] font-semibold text-ink hover:border-ink"
          />
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {offered && (
            <button
              type="button"
              aria-pressed={drafting}
              title="Describe an app; an AI drafts a design and the engine checks it"
              className={`${button} ${drafting ? "border-pen bg-pen-soft text-pen-deep" : ""}`}
              onClick={() => draftStore.getState().toggle()}
            >
              Draft a design
            </button>
          )}
          <button
            type="button"
            aria-pressed={readOnly}
            title={readOnly ? "Editing is locked. Users and failures still work." : "Lock editing: users and failures still work"}
            className={`${button} ${readOnly ? "border-pen bg-pen-soft text-pen-deep" : ""}`}
            onClick={() => designStore.getState().setReadOnly(!readOnly)}
          >
            {readOnly && <span aria-hidden>✓ </span>}Read-only
          </button>
          <select
            aria-label="Open a template or scenario"
            className={`${button} w-[92px] pr-1`}
            value=""
            onChange={(e) => {
              const [group, id] = e.currentTarget.value.split(":");
              const template = group === "t" && TEMPLATES.find((t) => t.id === id);
              const scenario = group === "s" && SCENARIOS.find((s) => s.id === id);
              if (template) openTemplate(template);
              if (scenario) openScenario(scenario);
            }}
          >
            <option value="" disabled>Open…</option>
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
          <button type="button" className={button} onClick={newDesign} aria-label="New design" title="Start a new, empty design">New</button>
          <label className={`${button} flex cursor-pointer items-center focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-pen`}>
            Import
            <input
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = ""; // the same file can be picked again
                if (file) void importFile(file);
              }}
            />
          </label>
          <button type="button" className={button} onClick={exportDesign}>Export</button>
          <button
            type="button"
            className={button}
            title="Copy a link that opens this design, read-only"
            onClick={async () => {
              if (await shareLink()) {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }
            }}
          >
            <span aria-live="polite">{copied ? "Copied" : "Share"}</span>
          </button>
          <Account />
          <ThemeToggle />
        </div>
      </div>
      <div className="flex w-[360px] flex-none items-center justify-between border-l border-rule px-5" aria-label="Result">
        <Stat value={s === null ? "n/a" : share(s)} label="of requests succeed" tone={s === null || s >= 0.999 ? "" : s >= 0.9 ? "text-warm" : "text-hot"} />
        <Stat value={latency} label="average latency" tone={latency === "unbounded" ? "text-hot" : ""} />
        <Stat value={r ? usd(r.cost.monthlyUsd) : "n/a"} label="per month" tone="" />
      </div>
    </header>
  );
}

function Stat({ value, label, tone }: { value: string; label: string; tone: string }) {
  return (
    <div>
      <b className={`block font-figures text-[16px] font-semibold leading-5 ${tone}`}>{value}</b>
      <span className="text-[12px] leading-4 text-pencil">{label}</span>
    </div>
  );
}
