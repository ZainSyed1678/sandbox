"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { ModelNode } from "../engine/types";
import { CATALOG, configLine, Glyph } from "./catalog";

export type CardNode = Node<{ model: ModelNode }, "component">;

/** A component on the pad: ink-ruled card, family glyph, id, type and configuration. Stacked layers when instances > 1. */
export function ComponentNode({ data, selected }: NodeProps<CardNode>) {
  const node = data.model;
  const info = CATALOG[node.type];
  const stacked = "instances" in node.params && node.params.instances > 1;
  const isClient = node.type === "client";
  const isLeaf = node.type === "sql" || node.type === "nosql" || node.type === "objectStorage";
  return (
    <div className="relative w-[160px]">
      {stacked && (
        <>
          <div aria-hidden className="absolute inset-0 translate-x-2 translate-y-2 rounded-sheet border border-ink bg-sheet" />
          <div aria-hidden className="absolute inset-0 translate-x-1 translate-y-1 rounded-sheet border border-ink bg-sheet" />
        </>
      )}
      <div
        className={`relative flex h-[100px] flex-col rounded-sheet border bg-sheet px-[11px] py-[10px] ${selected ? "border-pen outline-2 outline-offset-3 outline-pen" : "border-ink"}`}
      >
        <div className="flex items-center gap-2">
          <Glyph family={info.family} />
          <span className="text-[16px] font-semibold leading-5">{node.id}</span>
        </div>
        <p className="mt-1 text-[12px] leading-4 text-pencil">{info.label}</p>
        <p className="mt-auto font-figures text-[12px] leading-4">{configLine(node)}</p>
      </div>
      {!isClient && <Handle type="target" position={Position.Left} aria-label={`Connect into ${node.id}`} />}
      {!isLeaf && <Handle type="source" position={Position.Right} aria-label={`Connect from ${node.id}`} />}
    </div>
  );
}
