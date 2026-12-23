"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { ScenarioPanel } from "./ScenarioPanel";
import { assumptionsFor, changedAssumptions, isSized, type AssumptionKey, type SizedNode } from "../engine/figures";
import type { Carries, ModelNode } from "../engine/types";
import { designStore, useAnalysis, useDesign } from "../store/useDesign";
import { useScenario } from "../store/useScenario";
import { CATALOG } from "./catalog";
import { assumptionLabel, assumptionSum } from "./describe";
import { EdgeReport, NodeReport, Overview } from "./Results";
import { Tutor } from "./Tutor";

const box = "h-[30px] rounded-sheet border border-pencil bg-sheet px-2 text-[14px] hover:border-ink";
const input = `${box} w-[96px] text-right font-figures`;
const choice = `${box} min-w-[96px] text-left font-ui`;

/** A labelled control. The control's name is the label alone; the hint is its description (not part of the name). */
type ControlIds = { id: string; "aria-describedby"?: string };
function Field({ label, hint, children }: { label: string; hint?: string; children: (ids: ControlIds) => ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span>
        <label htmlFor={id}>{label}</label>
        {hint && <span id={hintId} className="block text-[12px] leading-4 text-pencil">{hint}</span>}
      </span>
      {children(hint ? { id, "aria-describedby": hintId } : { id })}
    </div>
  );
}

/**
 * A number box that only commits finite values within its bounds, so the store never holds NaN.
 * It keeps its own text while typing ("1" then "12"), and follows the store when the value changes elsewhere.
 */
export function NumberInput({ value, min, max, step = 1, onChange, className = input, label, ids }: {
  value: number; min: number; max?: number; step?: number | "any"; onChange: (v: number) => void; className?: string; label?: string; ids?: ControlIds;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((t) => (Number(t) === value && t.trim() !== "" ? t : String(value)));
  }, [value]);
  return (
    <input
      type="number"
      className={className}
      value={text}
      min={min}
      max={max}
      step={step}
      aria-label={label}
      {...ids}
      onChange={(e) => {
        setText(e.currentTarget.value);
        const v = e.currentTarget.valueAsNumber;
        if (Number.isFinite(v) && v >= min && (max === undefined || v <= max)) onChange(v);
      }}
    />
  );
}

function NumberField({ label, hint, value, min, max, step = 1, onChange }: {
  label: string; hint?: string; value: number; min: number; max?: number; step?: number | "any"; onChange: (v: number) => void;
}) {
  return (
    <Field label={label} {...(hint ? { hint } : {})}>
      {(ids) => <NumberInput ids={ids} value={value} min={min} {...(max === undefined ? {} : { max })} step={step} onChange={onChange} />}
    </Field>
  );
}

/** D31a: an opt-in behaviour, off unless ticked. */
function CheckField({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field label={label} hint={hint}>
      {(ids) => <input type="checkbox" {...ids} className="h-4 w-4 accent-ink" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />}
    </Field>
  );
}

function SizeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Size">
      {(ids) => (
        <select {...ids} className={choice} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
          <option value="S">Small</option>
          <option value="M">Medium</option>
          <option value="L">Large</option>
        </select>
      )}
    </Field>
  );
}

function NodeFields({ node }: { node: ModelNode }) {
  const set = (patch: Record<string, number | string | boolean>) => designStore.getState().updateNode(node.id, patch);
  const p = node.params as Record<string, number | string>;
  const inScenario = useScenario((s) => s.active !== null);
  return (
    <>
      {node.type === "client" && (
        <>
          <NumberField label="Share of users" hint="Relative to other clients" value={node.params.userShare} min={0} step={0.1} onChange={(v) => set({ userShare: v })} />
          <NumberField label="Requests per user" hint="Per minute" value={node.params.requestsPerUserPerMin} min={0} onChange={(v) => set({ requestsPerUserPerMin: v })} />
          <NumberField label="Reads" hint="Share of requests, 0 to 1" value={node.params.readRatio} min={0} max={1} step={0.05} onChange={(v) => set({ readRatio: v })} />
          <NumberField label="Retries" hint="Tries again after a failure, 0 to 5" value={node.params.retries ?? 0} min={0} max={5} onChange={(v) => set({ retries: Math.round(v) })} />
        </>
      )}
      {"instances" in p && <NumberField label="Instances" value={Number(p.instances)} min={1} onChange={(v) => set({ instances: Math.round(v) })} />}
      {"size" in p && <SizeField value={String(p.size)} onChange={(v) => set({ size: v })} />}
      {"hitRate" in p && <NumberField label="Hit rate" hint="Share of reads answered here, 0 to 1" value={Number(p.hitRate)} min={0} max={1} step={0.05} onChange={(v) => set({ hitRate: v })} />}
      {(node.type === "cache" || node.type === "cdn") && (
        <CheckField label="Fall back" hint="If it's down, requests go straight to its origin" checked={node.params.fallback === true} onChange={(v) => set({ fallback: v })} />
      )}
      {node.type === "external" && (
        // D40m: locked in a scenario, where raising the provider's limit would pass the Flash sale.
        <fieldset disabled={inScenario}>
          <NumberField label="Limit" hint="Calls a second it allows" value={node.params.limit} min={1e-6} max={1e9} step="any" onChange={(v) => set({ limit: v })} />
          <NumberField label="Time per call" hint="Milliseconds, however busy it is" value={node.params.latencyMs} min={0} max={1e9} step="any" onChange={(v) => set({ latencyMs: v })} />
          <NumberField label="Monthly price" hint="Dollars; a flat fee, not per call" value={node.params.monthlyUsd} min={0} max={1e9} step="any" onChange={(v) => set({ monthlyUsd: v })} />
          <p className="text-[12px] leading-4 text-pencil">{inScenario ? "The provider sets these. Locked while you play a scenario." : <>Round estimates: use your provider&apos;s own figures.</>}</p>
        </fieldset>
      )}
      {node.type === "limiter" && (
        <>
          <NumberField label="Limit" hint="Requests a second it lets through, from everyone together" value={node.params.limit} min={1e-6} max={1e9} step="any" onChange={(v) => set({ limit: v })} />
          <NumberField label="Time per request" hint="Milliseconds" value={node.params.latencyMs} min={0} max={1e9} step="any" onChange={(v) => set({ latencyMs: v })} />
          <NumberField label="Monthly price" hint="Dollars" value={node.params.monthlyUsd} min={0} max={1e9} step="any" onChange={(v) => set({ monthlyUsd: v })} />
          <p className="text-[12px] leading-4 text-pencil">Round estimates, not a provider&apos;s figures.</p>
        </>
      )}
      {node.type === "sql" && (
        <>
          <NumberField label="Shards" hint="Each has its own share of the data, 1 to 100" value={node.params.shards ?? 1} min={1} max={100} onChange={(v) => set({ shards: Math.round(v) })} />
          <NumberField label="Read replicas" {...((node.params.shards ?? 1) > 1 ? { hint: "For each shard" } : {})} value={node.params.readReplicas} min={0} onChange={(v) => set({ readReplicas: Math.round(v) })} />
          <NumberField label="Replication cost" hint="Replica work per write; 1 = same as the write" value={node.params.replicationCost} min={0} step={0.1} onChange={(v) => set({ replicationCost: v })} />
          <CheckField label="Failover" hint="If the primary fails, a replica takes over" checked={node.params.failover === true} onChange={(v) => set({ failover: v })} />
        </>
      )}
      {node.type === "dns" && <p className="py-1.5 text-pencil">Nothing to configure: DNS splits by the weights on its edges.</p>}
    </>
  );
}

/** D40b: where a part's capacity, time and price come from. Closed until asked for; locked in a scenario, where a $0 price would meet a cost goal. */
function Assumptions({ node, readOnly }: { node: SizedNode; readOnly: boolean }) {
  const inScenario = useScenario((s) => s.active !== null);
  const values = assumptionsFor(node.type, node.params.assumptions);
  const { setAssumption, resetAssumptions } = designStore.getState();
  const changed = changedAssumptions(node).length > 0;
  return (
    <details className="mt-2 border-t border-rule pt-3">
      <summary className="cursor-pointer font-semibold">
        Assumptions{changed && <span className="font-normal text-pencil"> (edited)</span>}
      </summary>
      <p className="mt-2 font-figures text-[12px] leading-4">{assumptionSum(node)}</p>
      <p className="mt-1 text-[12px] leading-4 text-pencil">
        {node.type === "sql" ? "For each copy" : "For each instance"}. Round estimates, not a provider&apos;s figures.
        {inScenario && " Locked while you play a scenario."}
      </p>
      <fieldset disabled={readOnly || inScenario} className="mt-1">
        {(Object.keys(values) as AssumptionKey[]).map((key) => {
          const { label, hint } = assumptionLabel(node, key);
          const divides = key === "workMs" || key === "limitPerUnit"; // above 0 (D40b)
          return <NumberField key={key} label={label} hint={hint} value={values[key]!} min={divides ? 1e-6 : 0} max={1e9} step="any" onChange={(v) => setAssumption(node.id, key, v)} />;
        })}
        {changed && (
          <button type="button" onClick={() => resetAssumptions(node.id)} className="mt-1 h-[30px] rounded-sheet border border-pencil bg-sheet px-3 text-[13px] font-semibold text-ink hover:border-ink">
            Reset to defaults
          </button>
        )}
      </fieldset>
    </details>
  );
}

/**
 * D24a: kill or restore the component; a SQL node can also lose just its primary.
 * Allowed in read-only mode: testing failures is how a fixed design is explored.
 */
function FailureControls({ node }: { node: Exclude<ModelNode, { type: "client" }> }) {
  const { setKilled, setPrimaryKilled } = designStore.getState();
  const killed = node.killed === true;
  const primaryKilled = node.type === "sql" && node.primaryKilled === true;
  // D31: what the opt-in failover and fallback change about a failure.
  const promoted = primaryKilled && node.type === "sql" && node.params.failover === true && node.params.readReplicas >= 1;
  const fallsBack = killed && (node.type === "cache" || node.type === "cdn") && node.params.fallback === true;
  const btn = (danger: boolean) =>
    `h-[30px] rounded-sheet border px-3 text-[13px] font-semibold ${danger ? "border-hot bg-sheet text-hot hover:bg-hot-soft" : "border-pencil bg-sheet text-ink hover:border-ink"}`;
  return (
    <div className="mt-2 border-t border-rule pt-3">
      <h3 className="font-semibold">Failure test</h3>
      <p className="mb-2 text-[12px] leading-4 text-pencil">
        {fallsBack
          ? `${node.id} is down: requests go straight to its origin until restored.`
          : killed
            ? `${node.id} is down: it handles nothing until restored.`
            : promoted
              ? "The primary is down: a replica took over, so writes carry on with one replica fewer."
              : primaryKilled
                ? "The primary is down: writes fail; replicas keep serving reads, which may be stale."
                : "Kill it to see what still works. Its settings are kept."}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn(!killed)} onClick={() => setKilled(node.id, !killed)}>
          {killed ? `Restore ${node.id}` : `Kill ${node.id}`}
        </button>
        {node.type === "sql" && !killed && (
          <button type="button" className={btn(!primaryKilled)} onClick={() => setPrimaryKilled(node.id, !primaryKilled)}>
            {primaryKilled ? "Restore primary" : "Kill primary"}
          </button>
        )}
      </div>
    </div>
  );
}

/** D35f: results or the tutor. The scenario brief stays above both. */
function Tabs({ tutor, onChange }: { tutor: boolean; onChange: (tutor: boolean) => void }) {
  return (
    <div role="group" aria-label="Panel" className="mb-4 flex flex-none rounded-sheet border border-pencil bg-sheet p-[2px]">
      {[false, true].map((t) => (
        <button key={String(t)} type="button" aria-pressed={tutor === t} onClick={() => onChange(t)} className={`h-[28px] flex-1 rounded-[2px] text-[13px] font-semibold ${tutor === t ? "bg-pen text-on-pen" : "hover:bg-pen-soft"}`}>
          {t ? "Tutor" : "Results"}
        </button>
      ))}
    </div>
  );
}

/**
 * One panel: the selected node or edge (its fields, then its results), or with nothing selected the results overview.
 * `withTutor`: the sandbox's panel also has the Tutor tab; the How it works tour's doesn't.
 */
export function Inspector({ withTutor = false }: { withTutor?: boolean }) {
  const selected = useDesign((s) => s.selected);
  const node = useDesign((s) => (s.selected?.kind === "node" ? s.nodes.find((n) => n.id === s.selected!.id) : undefined));
  const edge = useDesign((s) => (s.selected?.kind === "edge" ? s.edges.find((e) => e.id === s.selected!.id) : undefined));
  const fromTopic = useDesign((s) => s.nodes.some((n) => n.id === edge?.source && n.type === "topic"));
  const settings = useDesign((s) => s.settings);
  const readOnly = useDesign((s) => s.readOnly);
  const [tutor, setTutor] = useState(false);
  useEffect(() => {
    if (selected) setTutor(false); // a component was picked: show its fields
  }, [selected]);
  const { model, result } = useAnalysis();
  const r = result.status === "invalid" ? null : result;
  const { deleteNode, deleteEdge, updateEdge, select } = designStore.getState();
  const back = (
    <button type="button" onClick={() => select(null)} className="mb-3 self-start font-semibold text-pen hover:underline hover:underline-offset-3">
      <span aria-hidden>‹ </span>Overview
    </button>
  );

  const frame = "relative flex flex-col overflow-auto border-l border-rule bg-pad-raised p-5";
  if (tutor)
    return (
      <aside aria-label="Inspector" className={frame}>
        <ScenarioPanel />
        <Tabs tutor onChange={setTutor} />
        <Tutor />
      </aside>
    );

  return (
    <aside aria-label="Inspector" className={frame}>
      <ScenarioPanel />
      {withTutor && <Tabs tutor={false} onChange={setTutor} />}
      {node && (
        <>
          {back}
          <h2 className="text-[20px] font-semibold leading-7">{node.id}</h2>
          <p className="mb-4 text-[13px] text-pencil">{CATALOG[node.type].label} · {CATALOG[node.type].note}</p>
          <fieldset disabled={readOnly} className="border-t border-rule pt-2">
            <NodeFields node={node} />
          </fieldset>
          {isSized(node) && <Assumptions key={node.id} node={node} readOnly={readOnly} />}
          {node.type !== "client" && <FailureControls node={node} />}
          {r && <NodeReport model={model} r={r} id={node.id} />}
          {!readOnly && (
            <div className="mt-auto pt-6">
              <div className="border-t border-rule pt-4">
                <button type="button" onClick={() => deleteNode(node.id)} className="h-10 rounded-sheet border border-hot bg-sheet px-4 font-semibold text-hot hover:bg-hot-soft">
                  Delete {node.id}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {edge && (
        <>
          {back}
          <h2 className="text-[20px] font-semibold leading-7">{edge.source} → {edge.target}</h2>
          <p className="mb-4 text-[13px] text-pencil">Connection</p>
          <fieldset disabled={readOnly} className="border-t border-rule pt-2">
            {fromTopic ? (
              // D40e: not a weight: every subscriber gets its own copy.
              <NumberField label="Wants" hint="Percent of the topic's messages, 0 to 100" value={Number((edge.ratio * 100).toFixed(4))} min={0} max={100} step="any" onChange={(v) => updateEdge(edge.id, { ratio: v / 100 })} />
            ) : (
              <NumberField label="Weight" hint="Share when the source splits traffic" value={edge.ratio} min={0} step={0.5} onChange={(v) => updateEdge(edge.id, { ratio: v })} />
            )}
            <Field label="Carries">
              {(ids) => (
                <select {...ids} className={choice} value={edge.carries} onChange={(e) => updateEdge(edge.id, { carries: e.currentTarget.value as Carries })}>
                  <option value="both">Reads and writes</option>
                  <option value="reads">Reads only</option>
                  <option value="writes">Writes only</option>
                </select>
              )}
            </Field>
          </fieldset>
          {r && <EdgeReport r={r} edge={edge} />}
          {!readOnly && (
            <div className="mt-auto pt-6">
              <div className="border-t border-rule pt-4">
                <button type="button" onClick={() => deleteEdge(edge.id)} className="h-10 rounded-sheet border border-hot bg-sheet px-4 font-semibold text-hot hover:bg-hot-soft">
                  Delete connection
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {!selected && (
        <>
          {result.status === "invalid" ? (
            <div>
              <p className="mb-4 text-[20px] font-semibold leading-7">The design can&apos;t be analysed until {result.errors.length === 1 ? "this is" : "these are"} fixed.</p>
              <ul className="border-t border-rule pt-2">
                {result.errors.map((e, i) => <li key={i} className="py-1 text-hot">{e.message}</li>)}
              </ul>
            </div>
          ) : (
            <Overview model={model} r={result} />
          )}
          <fieldset disabled={readOnly} className="mt-auto pt-6">
            <h3 className="border-t border-rule pt-3 font-semibold">Network</h3>
            <NumberField label="Hop" hint="Milliseconds per connection" value={settings.hopMs} min={0} step={0.5} onChange={(v) => designStore.setState((s) => ({ settings: { ...s.settings, hopMs: v } }))} />
          </fieldset>
        </>
      )}
    </aside>
  );
}
