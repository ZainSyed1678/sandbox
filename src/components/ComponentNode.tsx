"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { createContext, useContext } from "react";
import { is } from "../engine/registry";
import type { ModelNode } from "../engine/types";
import { useAnalysis } from "../store/useDesign";
import { CATALOG, configLine } from "./catalog";
import { changedText, levelFor, num, pct, total, workedLines, type Level } from "./describe";
import { LoadBar, toneOf, Txt } from "./Figures";
import { ComponentIcon } from "./icons";

export type CardNode = Node<{ model: ModelNode }, "component">;

/** D29f: the ids a lesson stop is about; their cards get a dashed pen outline. Empty in the sandbox. */
export const Highlighted = createContext<ReadonlySet<string>>(new Set());

/**
 * A component on the pad: a card in its category's colour, its name in the component's own (framed in amber or red near and over capacity) with its id, type, configuration and load bar.
 * Under it, the load sum; over it, a bracket if it is a single point of failure. Stacked layers when instances or shards > 1.
 */
export function ComponentNode({ data, selected }: NodeProps<CardNode>) {
  const node = data.model;
  const { model, result } = useAnalysis();
  const highlighted = useContext(Highlighted).has(node.id);
  const info = CATALOG[node.type];
  const stacked = ("instances" in node.params && node.params.instances > 1) || (node.type === "sql" && (node.params.shards ?? 1) > 1);
  const isClient = node.type === "client";
  const isLeaf = is(node, "sqlStore") || is(node, "store") || is(node, "external");

  const r = result.status === "invalid" ? null : result;
  const res = r?.nodes[node.id];
  const level: Level = res && !isClient ? levelFor(node, res) : "ok";
  const spof = r?.spofs.find((s) => s.nodeId === node.id);

  let row: { label: string; value: string } | null = null;
  if (r && res) {
    if (isClient) row = { label: "sends", value: `${num(total(r.clients[node.id]?.demand ?? res.offered))} req/s` };
    else if (node.type === "sql" && node.primaryKilled && !node.killed && res.pools?.replicas)
      row = { label: "replicas", value: pct(res.pools.replicas.offeredLoad) }; // the line under the card says the primary is down
    else if (res.status === "down") row = { label: "down", value: "0 handled" };
    else if (node.type === "dns") row = { label: "passes", value: `${num(total(res.offered))} req/s` };
    else row = { label: "load", value: pct(res.offeredLoad) };
  }
  const showBar = r && res && !isClient && node.type !== "dns";
  const lines = r && res ? workedLines(model, r, node.id) : [];
  const changed = changedText(node);
  const type = level === "down" ? "down" : node.type;
  const layer = "card-face absolute inset-0 rounded-sheet border";

  return (
    <div className="relative w-[160px]">
      {spof && <div className="spof">{spof.part === "primary" ? "Single point of failure (primary)" : "Single point of failure"}</div>}
      {stacked && (
        <>
          <div aria-hidden data-type={type} className={`${layer} translate-x-2 translate-y-2`} />
          <div aria-hidden data-type={type} className={`${layer} translate-x-1 translate-y-1`} />
        </>
      )}
      <div
        data-type={type}
        className={`card card-face ${level} relative flex h-[120px] flex-col rounded-sheet border px-[11px] py-[10px] ${selected ? "outline-2 outline-offset-3 outline-pen" : highlighted ? "outline-2 outline-offset-4 outline-dashed outline-pen" : ""}`}
      >
        <div className="flex items-center gap-2">
          <ComponentIcon type={node.type} down={level === "down"} />
          <span className="name text-[16px] font-bold leading-5">{node.id}</span>
        </div>
        <p className="mt-1 flex justify-between gap-1 whitespace-nowrap text-[12px] leading-4 text-pencil">
          <span className="truncate">
            {info.label}
            {"hitRate" in node.params && ` · ${Math.round(node.params.hitRate * 100)}% hits`}
          </span>
          {/* D40b: its figures aren't the defaults, in shared designs too. */}
          {changed && <span className="font-semibold text-ink" title={`Assumptions changed: ${changed}`}>edited</span>}
        </p>
        <p className="truncate font-figures text-[12px] leading-4" title={configLine(node)}>{configLine(node)}</p>
        {row && (
          <div className="load">
            <div className={`flex justify-between font-figures text-[12px] font-semibold leading-4 ${toneOf(level)}`}>
              <span>{row.label}</span>
              <span>{row.value}</span>
            </div>
            {showBar && <LoadBar load={res!.offeredLoad} level={level} />}
          </div>
        )}
      </div>
      {lines.length > 0 && (
        <p className={`pointer-events-none absolute left-[-2px] top-[128px] whitespace-nowrap bg-pad px-[2px] font-figures text-[12px] leading-4 ${toneOf(level)}`}>
          {lines.map((l, i) => (
            <span key={i} className="block"><Txt>{l}</Txt></span>
          ))}
        </p>
      )}
      {!isClient && <Handle type="target" position={Position.Left} aria-label={`Connect into ${node.id}`} />}
      {!isLeaf && <Handle type="source" position={Position.Right} aria-label={`Connect from ${node.id}`} />}
    </div>
  );
}
