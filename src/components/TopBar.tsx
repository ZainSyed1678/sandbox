"use client";

import { designStore, useAnalysis, useDesign } from "../store/useDesign";
import { latencyText, num, share, total, usd } from "./describe";
import { NumberInput } from "./Inspector";

/** 1,234 ⇒ 1,200: two significant figures, so the slider lands on round numbers. */
const nice = (x: number) => {
  const p = 10 ** (Math.floor(Math.log10(x)) - 1);
  return Math.round(x / p) * p;
};
const setUsers = (totalUsers: number) => designStore.setState((s) => ({ settings: { ...s.settings, totalUsers } }));

/** Scenario bar: users (log slider from 100 to 10 million, plus an exact box) and the three headline results. */
export function TopBar() {
  const users = useDesign((s) => s.settings.totalUsers);
  const { result } = useAnalysis();
  const r = result.status === "invalid" ? null : result;
  const demand = r ? Object.values(r.clients).reduce((s, c) => s + total(c.demand), 0) : null;
  const s = r?.overall.successCombined ?? null;
  const latency = r ? latencyText(r.overall) : "n/a";

  return (
    <header className="flex min-w-0 items-stretch border-b border-rule bg-pad-raised">
      <div className="flex min-w-0 flex-1 items-center gap-6 px-5">
        <h1 className="whitespace-nowrap text-[16px] font-bold leading-5">System Design Sandbox</h1>
        <div className="flex items-center gap-2 whitespace-nowrap text-[12px] text-pencil">
          <label htmlFor="users-slider">Users</label>
          <input
            id="users-slider"
            type="range"
            min={2}
            max={7}
            step={0.01}
            value={Math.log10(Math.max(users, 100))}
            aria-valuetext={`${num(users)} users`}
            onChange={(e) => setUsers(nice(10 ** e.currentTarget.valueAsNumber))}
            className="w-[140px] accent-pen"
          />
          <NumberInput
            value={users}
            min={0}
            step={1000}
            label="Users, exact number"
            onChange={(v) => setUsers(Math.round(v))}
            className="h-[30px] w-[104px] rounded-sheet border border-pencil bg-sheet px-2 text-right font-figures text-[14px] font-semibold text-ink hover:border-ink"
          />
          {demand !== null && <span className="fig text-ink">= {num(demand)} req/s</span>}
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
