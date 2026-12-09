"use client";

import type { AnalysisResult, Edge, Model } from "../engine/types";
import { review, type Finding } from "../review/review";
import { designStore } from "../store/useDesign";
import { costLine, delta, downTime, droppedText, fixGroups, ms, num, pct, share, spofLines, total, usd, verdict, workedLines, type FixGroup } from "./describe";
import { Txt } from "./Figures";

const open = (id: string) => designStore.getState().select({ kind: "node", id });

function Working({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="working" aria-label="Working">
      {lines.map((l, i) => (
        <span key={i} className="block"><Txt>{l}</Txt></span>
      ))}
    </div>
  );
}

function Fix({ fix }: { fix: FixGroup }) {
  return (
    <button type="button" onClick={() => open(fix.ids[0]!)} className="group block w-full py-1.5 text-left [&+&]:border-t [&+&]:border-dashed [&+&]:border-rule">
      <span className="flex justify-between gap-3">
        <span className="font-semibold group-hover:underline group-hover:underline-offset-3">{fix.label}</span>
        <span className="fig whitespace-nowrap font-semibold">{delta(fix.deltaUsd)}</span>
      </span>
      <span className="block text-[13px] text-pencil">{fix.why}</span>
    </button>
  );
}

/** D26: one review finding. Severity is a word, never amber or red (DESIGN.md Signal Only Rule). */
function ReviewFinding({ finding }: { finding: Finding }) {
  return (
    <div className="py-1.5 [&+&]:border-t [&+&]:border-dashed [&+&]:border-rule">
      <p className="text-[12px] leading-4 font-semibold tracking-wide text-pencil uppercase">{finding.severity}</p>
      <p className="font-semibold">{finding.title}</p>
      <p className="text-[13px] text-pencil">{finding.why}</p>
      <p className="mt-1 flex flex-wrap gap-x-3 text-[13px]">
        {finding.nodeIds.map((id) => (
          <button key={id} type="button" onClick={() => open(id)} className="fig text-pen hover:underline hover:underline-offset-3">
            {id}
          </button>
        ))}
      </p>
    </div>
  );
}

/** Nothing selected: how the whole design copes, what to change, what can't fail, what it costs. */
export function Overview({ model, r }: { model: Model; r: AnalysisResult }) {
  const { sentence, working } = verdict(model, r);
  const fixes = fixGroups(model, r);
  const spofs = spofLines(model, r);
  const findings = review(model);
  const fixTotal = fixes.reduce((s, f) => s + (f.deltaUsd ?? 0), 0);
  return (
    <div className="results">
      <p aria-live="polite" className="mb-4 text-[20px] font-semibold leading-7 text-pretty">{sentence}</p>
      <Working lines={working} />
      {r.overall.unreliable && r.overall.successCombined !== null && r.overall.successCombined > 0 && (
        <p className="mt-2 text-[13px] text-pencil">No latency figure: a saturated component&apos;s queue keeps growing, so there is no stable average.</p>
      )}
      {r.notices.length > 0 && (
        <>
          <h3>To finish the design</h3>
          <ul>{r.notices.map((n, i) => <li key={i} className="py-0.5 text-[13px]">{n.message}</li>)}</ul>
        </>
      )}
      <h3>Fix it: capacity</h3>
      {fixes.length ? (
        <>
          {fixes.map((f) => <Fix key={f.ids.join()} fix={f} />)}
          <p className="mt-1 text-[13px] text-pencil">
            <span className="fig"><Txt>{`${usd(r.cost.monthlyUsd)}/mo now → ${usd(r.cost.monthlyUsd + fixTotal)}/mo`}</Txt></span> with these changes
          </p>
        </>
      ) : (
        <p className="text-pencil">No capacity change needed: every component is at or under the 70% target.</p>
      )}
      <h3>Resilience</h3>
      {spofs.length ? (
        spofs.map((s) => (
          <button key={s.nodeId} type="button" onClick={() => open(s.nodeId)} className="group block w-full py-1.5 text-left [&+&]:border-t [&+&]:border-dashed [&+&]:border-rule">
            <span className="block font-semibold group-hover:underline group-hover:underline-offset-3">{s.label}</span>
            <span className="block text-[13px] text-pencil">{s.why}</span>
          </button>
        ))
      ) : (
        <p className="text-pencil">No single points of failure: every path has a second copy.</p>
      )}
      <h3>Review</h3>
      {findings.length ? (
        findings.map((f) => <ReviewFinding key={f.rule + f.nodeIds.join()} finding={f} />)
      ) : (
        <p className="text-pencil">No design smells found: no direct database access, uncached read-heavy paths, unguarded DNS or workers called directly.</p>
      )}
      <h3>Monthly cost</h3>
      <p className="fig">{usd(r.cost.monthlyUsd)}/mo</p>
      {costLine(model, r) && <p className="fig text-[12px] text-pencil">{costLine(model, r)}</p>}
      {r.warnings.length > 0 && (
        <>
          <h3>Also check</h3>
          <ul>{r.warnings.map((w, i) => <li key={i} className="py-0.5 text-[13px] text-pencil">{w.message}</li>)}</ul>
        </>
      )}
    </div>
  );
}

/** A selected component: its load sum, traffic, time, fix and cost. */
export function NodeReport({ model, r, id }: { model: Model; r: AnalysisResult; id: string }) {
  const node = model.nodes.find((n) => n.id === id);
  const res = r.nodes[id];
  if (!node || !res) return null;
  if (node.type === "client") {
    const c = r.clients[id];
    if (!c) return null;
    return (
      <div className="results">
        <Working lines={workedLines(model, r, id)} />
        <h3>Requests</h3>
        <dl>
          <dt>Sent</dt><dd>{num(c.demand.reads)} reads + {num(c.demand.writes)} writes/s</dd>
          <dt>Succeed</dt><dd>{c.successCombined === null ? "n/a" : share(c.successCombined)}</dd>
          <dt>Average latency</dt><dd>{c.successCombined === null || c.successCombined === 0 || c.latencyCombinedMs === null ? "n/a" : c.unreliable ? "unbounded" : ms(c.latencyCombinedMs)}</dd>
        </dl>
      </div>
    );
  }
  const lat = res.latency;
  const fix = fixGroups(model, r).find((f) => f.ids.includes(id));
  const down = downTime(model, r, id);
  return (
    <div className="results">
      <Working lines={workedLines(model, r, id)} />
      <h3>Traffic</h3>
      <dl>
        <dt>Arriving</dt><dd>{num(res.offered.reads)} reads + {num(res.offered.writes)} writes/s</dd>
        <dt>Handled</dt><dd>{num(res.accepted.reads)} + {num(res.accepted.writes)}</dd>
        <dt>Dropped</dt><dd className={res.dropFraction > 0 && total(res.offered) > 0 ? "text-hot" : ""}>{droppedText(res)}</dd>
        <dt>If everything before it kept up</dt><dd>{pct(res.potential.offeredLoad)}</dd>
      </dl>
      <h3>Time</h3>
      <dl>
        <dt>Each request spends here</dt><dd>{down ?? (res.status === "idle" ? "n/a" : lat.saturated ? "unbounded" : ms(lat.meanMs))}</dd>
        <dt>Typical / slow (p50 / p95)</dt><dd>{down ? "down" : lat.percentileStatus === "stable" && lat.p50Ms !== null && lat.p95Ms !== null ? `${ms(lat.p50Ms)} / ${ms(lat.p95Ms)}` : "not stable"}</dd>
        <dt>From here to the end</dt><dd>{down ?? (res.status === "idle" ? "n/a" : lat.unreliable.reads || lat.unreliable.writes ? "unbounded" : ms(Math.max(lat.endToEndMs.reads, lat.endToEndMs.writes)))}</dd>
      </dl>
      <h3>Fix it</h3>
      {fix ? <Fix fix={fix} /> : <p className="text-pencil">No change needed at the 70% target.</p>}
      <h3>Monthly cost</h3>
      <p className="fig">{usd(res.monthlyCostUsd)}/mo</p>
    </div>
  );
}

/** A selected connection: what flows on it. */
export function EdgeReport({ r, edge }: { r: AnalysisResult; edge: Edge }) {
  const res = r.edges[edge.id];
  if (!res) return null;
  const why = { active: "flowing", filtered: "not carried", idle: "no traffic", targetDown: "target removed by health check" } as const;
  return (
    <div className="results">
      <h3>Traffic</h3>
      <dl>
        <dt>Reads</dt><dd>{num(res.traffic.reads)}/s · {why[res.status.reads]}</dd>
        <dt>Writes</dt><dd>{num(res.traffic.writes)}/s · {why[res.status.writes]}</dd>
        <dt>Total</dt><dd>{num(total(res.traffic))} req/s</dd>
      </dl>
    </div>
  );
}
