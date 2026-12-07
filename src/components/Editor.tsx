"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge as FlowEdge,
  type EdgeChangeset,
  type NodeChangeset,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import type { NodeType } from "../store/design";
import { designStore, useDesign } from "../store/useDesign";
import { ComponentNode, type CardNode } from "./ComponentNode";
import { Inspector } from "./Inspector";
import { DRAG_TYPE, Palette } from "./Palette";

const nodeTypes = { component: ComponentNode };
const GRID = 20;
const snap = (v: number) => Math.round(v / GRID) * GRID;

function Canvas() {
  const nodes = useDesign((s) => s.nodes);
  const positions = useDesign((s) => s.positions);
  const edges = useDesign((s) => s.edges);
  const selected = useDesign((s) => s.selected);
  const { screenToFlowPosition } = useReactFlow();

  // React Flow keeps measured sizes on its own node objects, so it gets local copies; the store stays the source of truth.
  const [flowNodes, setFlowNodes] = useState<CardNode[]>([]);
  useEffect(() => {
    setFlowNodes((prev) =>
      nodes.map((model) => {
        const old = prev.find((n) => n.id === model.id);
        return {
          ...old,
          id: model.id,
          type: "component",
          position: positions[model.id] ?? { x: 0, y: 0 },
          data: { model },
          selected: selected?.kind === "node" && selected.id === model.id,
        };
      }),
    );
  }, [nodes, positions, selected]);

  const flowEdges = useMemo<FlowEdge[]>(
    () =>
      edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: "smoothstep",
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
        selected: selected?.kind === "edge" && selected.id === e.id,
        ...(e.carries !== "both" ? { label: e.carries === "reads" ? "reads" : "writes" } : {}),
        labelStyle: { font: "400 12px/16px var(--font-figures)" },
        labelBgStyle: { fill: "var(--color-pad)" },
      })),
    [edges, selected],
  );

  const onNodesChange = useCallback((changes: NodeChangeset<CardNode>) => {
    const store = designStore.getState();
    for (const change of changes) {
      if (change.type === "position" && change.position) store.moveNode(change.id, change.position);
      else if (change.type === "remove") store.deleteNode(change.id);
      else if (change.type === "select" && change.selected) store.select({ kind: "node", id: change.id });
    }
    setFlowNodes((current) => changes.applyTo(current));
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChangeset<FlowEdge>) => {
    const store = designStore.getState();
    for (const change of changes) {
      if (change.type === "remove") store.deleteEdge(change.id);
      else if (change.type === "select" && change.selected) store.select({ kind: "edge", id: change.id });
    }
  }, []);

  const onDrop = (event: DragEvent) => {
    const type = event.dataTransfer.getData(DRAG_TYPE) as NodeType;
    if (!type) return;
    event.preventDefault();
    const at = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const id = designStore.getState().addNode(type, { x: snap(at.x - 80), y: snap(at.y - 50) });
    designStore.getState().select({ kind: "node", id });
  };

  return (
    <section aria-label="Canvas" className="pad relative min-h-0" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={({ source, target }) => {
          if (source && target) designStore.getState().connect(source, target);
        }}
        onPaneClick={() => designStore.getState().select(null)}
        forceColorMode="light"
        snapToGrid
        snapGrid={[GRID, GRID]}
        deleteKeyCode={["Backspace", "Delete"]}
        minZoom={0.4}
        maxZoom={1.5}
      >
        <Background id="minor" variant={BackgroundVariant.Lines} gap={GRID} color="var(--color-grid)" lineWidth={1} />
        <Background id="major" variant={BackgroundVariant.Lines} gap={GRID * 5} color="var(--color-grid-major)" lineWidth={1} />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
      {nodes.length === 0 && (
        <p className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto max-w-[360px] -translate-y-1/2 border border-rule bg-pad-raised px-4 py-3 text-center text-pencil">
          Start with a Client from the palette, then add what it talks to.
        </p>
      )}
    </section>
  );
}

/** M12 editor: scenario bar, palette, pad canvas, inspector. No analysis results yet (M13). */
export function Editor() {
  const [canvasApi, setCanvasApi] = useState<((type: NodeType) => void) | null>(null);
  return (
    <ReactFlowProvider>
      <div className="grid h-screen grid-rows-[60px_1fr]">
        <header className="flex items-center gap-6 border-b border-rule bg-pad-raised px-5">
          <h1 className="text-[16px] font-bold leading-5">System Design Sandbox</h1>
          <p className="text-[12px] leading-4 text-pencil">Draw the design. Results for capacity, latency, failures and cost come next.</p>
        </header>
        <main className="grid min-h-0 grid-cols-[180px_1fr_360px]">
          <Palette onAdd={(type) => canvasApi?.(type)} />
          <Canvas />
          <Inspector />
        </main>
      </div>
      <AddAtCentre register={setCanvasApi} />
    </ReactFlowProvider>
  );
}

/** Pressing a palette item drops the component in the middle of the current view, nudged so repeats don't stack. */
function AddAtCentre({ register }: { register: (fn: (type: NodeType) => void) => void }) {
  const { screenToFlowPosition } = useReactFlow();
  useEffect(() => {
    let nudge = 0;
    register(() => (type: NodeType) => {
      const pane = document.querySelector(".pad")!.getBoundingClientRect();
      const at = screenToFlowPosition({ x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 });
      const slot = nudge++ % 8; // a row of four, then a second row
      const id = designStore.getState().addNode(type, { x: snap(at.x - 400 + (slot % 4) * 220), y: snap(at.y - 120 + Math.floor(slot / 4) * 180) });
      designStore.getState().select({ kind: "node", id });
    });
  }, [register, screenToFlowPosition]);
  return null;
}
