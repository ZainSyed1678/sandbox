"use client";

import { useMemo, type ReactNode } from "react";
import type { AnalysisResult, Edge, Model, Outcome } from "../engine/types";
import { review } from "../review/review";
import { designStore } from "../store/useDesign";
import { afterFixes, delta, downTime, droppedText, fixGroups, headline, levelFor, levelOf, ms, num, outcomeShares, pct, spofLines, total, usd, verdict, workedLines, type FixGroup } from "./describe";
import { LoadBar, toneOf, Txt } from "./Figures";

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

const percent = (part: number, whole: number) => `${whole > 0 ? Math.max(0, Math.min(1, part / whole)) * 100 : 0}%`;

/** One row of a bar graph: name, bar, value. Pressing it opens the component, when it is one. */
function Row({ name, value, tone = "", id, children }: { name: string; value: string; tone?: string; id?: string; children: ReactNode }) {
  const cells = <><span title={name}>{name}</span><span aria-hidden>{children}</span><span className={tone}>{value}</span></>;
  return id ? <button type="button" className="row" onClick={() => open(id)}>{cells}</button> : <div className="row">{cells}</div>;
}

/** A plain bar: `part` of `whole`, with a hatched end for what was lost. */
function Meter({ part, whole, lostPart = 0, type }: { part: number; whole: number; lostPart?: number; type?: string }) {
  return (
    <span className="meter" data-type={type}>
      <i style={{ width: percent(part, whole) }} />
      {lostPart > 0 && <i className="lost" style={{ width: percent(lostPart, whole) }} />}
    </span>
  );
}

/** Requests that succeed, are turned away by a limiter (D40f) and fail, as one bar. */
function Split({ sent, outcome }: { sent: number; outcome: Outcome }) {
  const success = outcome.successCombined ?? 0;
  const throttled = outcome.throttledCombined ?? 0;
  const failed = Math.max(0, 1 - success - throttled);
  const shares = outcomeShares(outcome);
  return (
    <>
      <span aria-hidden className="meter split">
        <i style={{ flexGrow: success }} />
        {throttled > 1e-9 && <i className="held" style={{ flexGrow: throttled }} />}
        {failed > 1e-9 && <i className="lost" style={{ flexGrow: failed }} />}
      </span>
      <p className="mt-1 flex justify-between text-[13px]">
        <span><b className="fig">{shares.succeed}</b> succeed</span>
        {throttled > 1e-9 && <span><b className="fig text-warm">{shares.throttled}</b> throttled</span>}
        {failed > 1e-9 && <span><b className="fig text-hot">{shares.fail}</b> fail</span>}
      </p>
      <p className="fig text-[12px] text-pencil">{num(sent)} req/s sent</p>
    </>
  );
}

/** A title the student can open for the explanation. */
function Why({ title, children }: { title: string; children: ReactNode }) {
  return <details><summary>{title}</summary><p>{children}</p></details>;
}

/** A recommendation: the load now and, with every fix applied, after. `sum`: show how the number was worked out (the bars already say the loads that follow it). */
function Fix({ fix, r, after, sum = false }: { fix: FixGroup; r: AnalysisResult; after: AnalysisResult | null; sum?: boolean }) {
  const id = fix.ids[0]!;
  const now = r.nodes[id]!;
  const then = after?.nodes[id];
  return (
    <div className="py-2 [&+&]:border-t [&+&]:border-dashed [&+&]:border-rule">
      <button type="button" onClick={() => open(id)} className="flex w-full justify-between gap-3 text-left font-semibold hover:underline hover:underline-offset-3">
        <span>{fix.label}</span>
        <span className="fig whitespace-nowrap">{delta(fix.deltaUsd)}</span>
      </button>
      <Row name="Now" value={pct(now.offeredLoad)} tone={toneOf(levelOf(now))}><LoadBar load={now.offeredLoad} level={levelOf(now)} /></Row>
      {then && fix.deltaUsd !== null && (
        <Row name="After" value={pct(then.offeredLoad)} tone={toneOf(levelOf(then))}><LoadBar load={then.offeredLoad} level={levelOf(then)} /></Row>
      )}
      {sum && <p className="mt-1 text-[12px] leading-4 text-pencil">{fix.why.split(". Now ")[0]}</p>}
    </div>
  );
}

const words = (code: string) => {
  const s = code.toLowerCase().replace(/_/g, " ").replace(/\b(lb|dns)\b/g, (w) => w.toUpperCase());
  return s[0]!.toUpperCase() + s.slice(1);
};

/** Nothing selected: graphs of how the whole design copes, what to change, what can't fail, what it costs. */
export function Overview({ model, r }: { model: Model; r: AnalysisResult }) {
  const after = useMemo(() => afterFixes(model, r), [model, r]);
  const fixes = fixGroups(model, r);
  const findings = review(model, r);
  const demand = Object.values(r.clients).reduce((s, c) => s + total(c.demand), 0);
  const success = r.overall.successCombined;
  const loads = model.nodes
    .filter((n) => n.type !== "client" && n.type !== "dns" && r.nodes[n.id])
    .map((n) => ({ id: n.id, res: r.nodes[n.id]!, level: levelFor(n, r.nodes[n.id]!) }))
    .sort((a, b) => (b.res.offeredLoad ?? Infinity) - (a.res.offeredLoad ?? Infinity) || (a.id < b.id ? -1 : 1));
  const costs = model.nodes
    .map((n) => ({ id: n.id, type: n.type, usd: r.nodes[n.id]?.monthlyCostUsd ?? 0 }))
    .filter((c) => c.usd > 0)
    .sort((a, b) => b.usd - a.usd || (a.id < b.id ? -1 : 1));
  return (
    <div className="results">
      <p className="mb-4 text-[20px] font-semibold leading-7 text-balance">{headline(r)}</p>
      {/* The graphs' story in a sentence, for screen readers. */}
      <p aria-live="polite" className="sr-only">{verdict(model, r).sentence}</p>
      {success !== null && demand > 0 && <Split sent={demand} outcome={r.overall} />}
      {r.notices.length > 0 && (
        <>
          <h3>To finish the design</h3>
          <ul>{r.notices.map((n, i) => <li key={i} className="py-0.5 text-[13px]">{n.message}</li>)}</ul>
        </>
      )}
      {loads.length > 0 && (
        <>
          <h3>Load</h3>
          <div className="rows">
            {loads.map(({ id, res, level }) => (
              <Row key={id} id={id} name={id} value={res.status === "down" ? "down" : pct(res.offeredLoad)} tone={toneOf(level)}>
                <LoadBar load={res.offeredLoad} level={level} />
              </Row>
            ))}
          </div>
        </>
      )}
      <h3>Fix it: capacity</h3>
      {fixes.length ? fixes.map((f) => <Fix key={f.ids.join()} fix={f} r={r} after={after} />) : <p className="text-pencil">Nothing to fix.</p>}
      <h3>If it fails</h3>
      {r.spofs.length ? (
        <div className="stops">
          <span /><span className="text-center text-[12px] text-pencil">Reads</span><span className="text-center text-[12px] text-pencil">Writes</span>
          {r.spofs.map((s) => {
            const name = s.part === "primary" ? `${s.nodeId} primary` : s.nodeId;
            return [
              <button key={name} type="button" onClick={() => open(s.nodeId)} className="min-h-6 truncate text-left hover:underline hover:underline-offset-3">{name}</button>,
              ...(["reads", "writes"] as const).map((k) => {
                const stops = s.affected.some((a) => a.class === k);
                return <span key={name + k} className={`cell ${stops ? "stop" : ""}`}><span className="sr-only">{k} </span>{stops ? "stop" : "carry on"}</span>;
              }),
            ];
          })}
        </div>
      ) : (
        <p className="text-pencil">No single point of failure.</p>
      )}
      <h3>Monthly cost</h3>
      <div className="rows">
        {costs.map((c) => (
          <Row key={c.id} id={c.id} name={c.id} value={usd(c.usd)}><Meter part={c.usd} whole={costs[0]!.usd} type={c.type} /></Row>
        ))}
      </div>
      <p className="mt-1 flex justify-between border-t border-rule pt-1 text-[13px] font-semibold"><span>Total</span><span className="fig">{usd(r.cost.monthlyUsd)}</span></p>
      {after && <p className="flex justify-between text-[13px] text-pencil"><span>With the fixes</span><span className="fig">{usd(after.cost.monthlyUsd)}</span></p>}
      {findings.length + r.warnings.length > 0 && (
        <>
          <h3>Also check</h3>
          {findings.map((f) => <Why key={f.rule + f.nodeIds.join()} title={f.title}>{f.why}</Why>)}
          {r.warnings.map((w, i) => <Why key={i} title={`${words(w.code)}${w.nodeIds.length ? `: ${w.nodeIds.join(", ")}` : ""}`}>{w.message}</Why>)}
        </>
      )}
    </div>
  );
}

/** A selected component: its load sum, then graphs of its traffic and time, its fix and cost. */
export function NodeReport({ model, r, id }: { model: Model; r: AnalysisResult; id: string }) {
  const after = useMemo(() => afterFixes(model, r), [model, r]);
  const node = model.nodes.find((n) => n.id === id);
  const res = r.nodes[id];
  if (!node || !res) return null;
  if (node.type === "client") {
    const c = r.clients[id];
    if (!c) return null;
    const { reads, writes } = c.demand;
    return (
      <div className="results">
        <Working lines={workedLines(model, r, id)} />
        <h3>Requests</h3>
        {c.successCombined !== null && <Split sent={reads + writes} outcome={c} />}
        <div className="rows mt-2">
          <Row name="Reads" value={`${num(reads)}/s`}><Meter part={reads} whole={Math.max(reads, writes)} /></Row>
          <Row name="Writes" value={`${num(writes)}/s`}><Meter part={writes} whole={Math.max(reads, writes)} /></Row>
        </div>
        <h3>Average latency</h3>
        <p className="fig">{c.successCombined === null || c.successCombined === 0 || c.latencyCombinedMs === null ? "n/a" : c.unreliable ? "unbounded" : ms(c.latencyCombinedMs)}</p>
      </div>
    );
  }
  const lat = res.latency;
  const fix = fixGroups(model, r).find((f) => f.ids.includes(id));
  const spof = spofLines(model, r).find((s) => s.nodeId === id);
  const down = downTime(model, r, id);
  const widest = Math.max(res.offered.reads, res.offered.writes);
  const dropping = res.dropFraction > 0 && total(res.offered) > 0;
  const wants = res.potential.offeredLoad;
  const held = res.offeredLoad !== null && wants !== null && wants > res.offeredLoad + 1e-9;
  // null: no honest figure (the queue never settles), drawn as a full hatched bar.
  const endless = lat.unreliable.reads || lat.unreliable.writes;
  const times: [string, number | null][] = [
    ["Average here", lat.saturated ? null : lat.meanMs],
    ["Slow (p95)", lat.percentileStatus === "stable" ? lat.p95Ms : null],
    ["To the end", endless ? null : Math.max(lat.endToEndMs.reads, lat.endToEndMs.writes)],
  ];
  const longest = Math.max(...times.map(([, t]) => t ?? 0));
  return (
    <div className="results">
      <Working lines={workedLines(model, r, id)} />
      <h3>Traffic</h3>
      <div className="rows">
        {(["reads", "writes"] as const).map((k) => (
          <Row key={k} name={k === "reads" ? "Reads" : "Writes"} value={`${num(res.offered[k])}/s`}>
            <Meter part={res.accepted[k]} whole={widest} lostPart={res.offered[k] * res.classDrop[k]} type={node.type} />
          </Row>
        ))}
      </div>
      {dropping && <p className="text-[13px]"><b className="fig text-hot">{droppedText(res)}</b> {node.type === "external" ? "refused" : node.type === "limiter" ? "turned away" : "dropped"}</p>}
      {held && (
        <>
          <h3>Load</h3>
          <Row name="Now" value={pct(res.offeredLoad)}><LoadBar load={res.offeredLoad} level={levelOf(res)} /></Row>
          <Row name="Full demand" value={pct(wants)}><LoadBar load={wants} level={wants! >= 1 ? "hot" : wants! >= 0.7 ? "warm" : "ok"} /></Row>
        </>
      )}
      <h3>Time</h3>
      {down || res.status === "idle" ? (
        <p className="fig text-[13px]">{down ?? "no traffic"}</p>
      ) : (
        <div className="rows">
          {times.map(([name, t]) => (
            <Row key={name} name={name} value={t === null ? "unbounded" : ms(t)} tone={t === null ? "text-hot" : ""}>
              {t === null ? <Meter part={0} whole={1} lostPart={1} /> : <Meter part={t} whole={longest} />}
            </Row>
          ))}
        </div>
      )}
      <h3>Fix it</h3>
      {fix ? <Fix fix={fix} r={r} after={after} sum /> : <p className="text-pencil">{node.type === "external" && dropping ? "You can't resize it. Call it less often: a cache for reads, a queue for writes." : "Nothing to fix."}</p>}
      {spof && (
        <>
          <h3>Resilience</h3>
          <Why title="Single point of failure">{spof.why}</Why>
        </>
      )}
      <h3>Monthly cost</h3>
      <p className="fig">{usd(res.monthlyCostUsd)}</p>
    </div>
  );
}

/** A selected connection: what flows on it. */
export function EdgeReport({ r, edge }: { r: AnalysisResult; edge: Edge }) {
  const res = r.edges[edge.id];
  if (!res) return null;
  const why = { active: "", filtered: "not carried", idle: "none", targetDown: "target down" } as const;
  return (
    <div className="results">
      <h3>Traffic</h3>
      <div className="rows">
        {(["reads", "writes"] as const).map((k) => (
          <Row key={k} name={k === "reads" ? "Reads" : "Writes"} value={why[res.status[k]] || `${num(res.traffic[k])}/s`}>
            <Meter part={res.traffic[k]} whole={Math.max(res.traffic.reads, res.traffic.writes)} />
          </Row>
        ))}
      </div>
      <p className="mt-1 fig text-[12px] text-pencil">{num(total(res.traffic))} req/s in total</p>
    </div>
  );
}
