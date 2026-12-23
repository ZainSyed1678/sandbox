"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type ConnectionLineComponentProps,
  type Edge as FlowEdge,
  type EdgeChangeset,
  type NodeChangeset,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import type { NodeType } from "../store/design";
import { designStore, useAnalysis, useDesign } from "../store/useDesign";
import { ComponentNode, type CardNode } from "./ComponentNode";
import { num, total } from "./describe";
import { Inspector } from "./Inspector";
import { NOTE_PREFIX, NoteNode, type NoteCard } from "./NoteNode";
import { DRAG_TYPE, Palette } from "./Palette";
import { Autosave } from "./Persistence";
import { TopBar } from "./TopBar";
import { DraftPanel } from "./DraftPanel";
import { draftOffered } from "../agents/store";
import { useScenario } from "../store/useScenario";

const nodeTypes = { component: ComponentNode, note: NoteNode };
type FlowNode = CardNode | NoteCard;

/**
 * While dragging a connection: a straight dashed pen line. React Flow's default bezier line crashed when the
 * edge was created mid-drag (its end position was null); a straight line needs only the two points.
 */
function ConnectionLine({ fromX, fromY, toX, toY }: ConnectionLineComponentProps) {
  return <path d={`M${fromX},${fromY}L${toX},${toY}`} className="react-flow__connection-path" fill="none" />;
}
const GRID = 20;
const snap = (v: number) => Math.round(v / GRID) * GRID;

/** The pad. `lesson`: the Learn page's pad (D29f), which has nothing to restore or edit, so no banners. `tour`: already on the How it works page, so no link to it. */
export function Canvas({ lesson = false, tour = false }: { lesson?: boolean; tour?: boolean }) {
  const offered = useScenario((s) => draftOffered(s.active)); // D38(a): never inside a scenario
  const nodes = useDesign((s) => s.nodes);
  const positions = useDesign((s) => s.positions);
  const edges = useDesign((s) => s.edges);
  const selected = useDesign((s) => s.selected);
  const notes = useDesign((s) => s.notes);
  const readOnly = useDesign((s) => s.readOnly);
  const { screenToFlowPosition } = useReactFlow();
  const { result } = useAnalysis();

  // React Flow keeps measured sizes on its own node objects, so it gets local copies; the store stays the source of truth.
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>([]);
  useEffect(() => {
    setFlowNodes((prev) => {
      const old = (id: string) => prev.find((n) => n.id === id);
      const cards = nodes.map((model): CardNode => ({
        ...(old(model.id) as CardNode | undefined),
        id: model.id,
        type: "component",
        position: positions[model.id] ?? { x: 0, y: 0 },
        data: { model },
        selected: selected?.kind === "node" && selected.id === model.id,
      }));
      // Notes sit under the cards and are never "selected": they aren't part of the design the panel describes.
      const pinned = notes.map((note): NoteCard => ({
        ...(old(NOTE_PREFIX + note.id) as NoteCard | undefined),
        id: NOTE_PREFIX + note.id,
        type: "note",
        position: { x: note.x, y: note.y },
        data: { note },
        selectable: false,
        zIndex: -1,
      }));
      return [...pinned, ...cards];
    });
  }, [nodes, positions, selected, notes]);

  // Each connection is labelled with the requests it carries; one that carries none is drawn dashed.
  const flowEdges = useMemo<FlowEdge[]>(() => {
    // Edges named by a validation error (e.g. the loop in CYCLE) are drawn in red.
    const wrong = new Set(result.status === "invalid" ? result.errors.flatMap((err) => err.edgeIds) : []);
    return edges.map((e) => {
        const traffic = result.status === "invalid" ? undefined : result.edges[e.id]?.traffic;
        const rps = traffic ? total(traffic) : null;
        const only = e.carries === "both" ? "" : ` ${e.carries}`;
        return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: "smoothstep",
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
        selected: selected?.kind === "edge" && selected.id === e.id,
        className: wrong.has(e.id) ? "error" : rps === 0 ? "idle" : "",
        label: rps === null ? (only.trim() || undefined) : `${num(rps)} req/s${only}`,
        labelStyle: { font: "400 12px/16px var(--font-figures)", fill: rps === 0 ? "var(--color-pencil)" : "var(--color-ink)" },
        labelBgStyle: { fill: "var(--color-pad)" },
        };
    });
  }, [edges, selected, result]);

  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => {
    const store = designStore.getState();
    for (const change of changes) {
      if (change.id.startsWith(NOTE_PREFIX)) {
        const id = change.id.slice(NOTE_PREFIX.length);
        if (change.type === "position" && change.position) store.moveNote(id, change.position);
        else if (change.type === "remove") store.deleteNote(id);
      } else if (change.type === "position" && change.position) store.moveNode(change.id, change.position);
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
    if (id) designStore.getState().select({ kind: "node", id });
  };

  return (
    <section aria-label="Canvas" className="pad relative min-h-0" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        onConnect={({ source, target }) => {
          if (source && target) designStore.getState().connect(source, target);
        }}
        onPaneClick={() => designStore.getState().select(null)}
        onMoveEnd={(_, viewport) => designStore.getState().setViewport(viewport)}
        connectionLineComponent={ConnectionLine}
        snapToGrid
        snapGrid={[GRID, GRID]}
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
        minZoom={0.4}
        maxZoom={1.5}
      >
        <Background id="minor" variant={BackgroundVariant.Lines} gap={GRID} color="var(--color-grid)" lineWidth={1} />
        <Background id="major" variant={BackgroundVariant.Lines} gap={GRID * 5} color="var(--color-grid-major)" lineWidth={1} />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
      {nodes.length > 0 && (
        <div aria-hidden className="pointer-events-none absolute bottom-4 right-4 flex flex-wrap gap-x-4 gap-y-1 rounded-sheet border border-rule bg-pad-raised px-3 py-2 text-[12px] leading-4 text-pencil">
          <span><s className="mr-1.5 inline-block h-[6px] w-4 bg-ink align-[1px]" />under 70%</span>
          <span><s className="mr-1.5 inline-block h-[6px] w-4 bg-warm align-[1px]" />70–99%</span>
          <span><s className="swatch over mr-1.5 inline-block h-[6px] w-4 align-[1px]" />over 100%: dropped</span>
          <span>bar runs 0–200%, ticks at 70% and 100%</span>
        </div>
      )}
      {!lesson && (
        <div className="absolute inset-x-5 top-4 z-10 flex flex-col gap-2">
          {offered && <DraftPanel />}
          <ProblemBanner />
          <FailureBanner />
        </div>
      )}
      {nodes.length === 0 && (
        <p className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto max-w-[360px] -translate-y-1/2 border border-rule bg-pad-raised px-4 py-3 text-center text-pencil">
          Start with a Client from the palette, then add what it talks to.
          {!tour && (
            <>
              <br />
              New here? <a href="/tour" className="pointer-events-auto font-semibold text-pen underline underline-offset-2">Watch how it works</a>
            </>
          )}
        </p>
      )}
    </section>
  );
}

/** The editor: scenario bar with headline results, palette, pad canvas, and one panel for editing and results. */
export function Editor() {
  const [canvasApi, setCanvasApi] = useState<((type: NodeType | "note") => void) | null>(null);
  return (
    <ReactFlowProvider>
      <div className="grid h-screen grid-rows-[minmax(60px,auto)_minmax(0,1fr)]">
        <TopBar />
        <main className="grid min-h-0 grid-cols-[180px_1fr_360px]">
          <Palette onAdd={(type) => canvasApi?.(type)} />
          <Canvas />
          <Inspector withTutor />
        </main>
      </div>
      <AddAtCentre register={setCanvasApi} />
      <Autosave />
    </ReactFlowProvider>
  );
}

/** Pressing a palette item drops the component in the middle of the current view, nudged so repeats don't stack. */
function AddAtCentre({ register }: { register: (fn: (type: NodeType | "note") => void) => void }) {
  const { screenToFlowPosition } = useReactFlow();
  useEffect(() => {
    register(() => (type: NodeType | "note") => {
      const pane = document.querySelector(".pad")!.getBoundingClientRect();
      const at = screenToFlowPosition({ x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 });
      if (type === "note") {
        const offset = (designStore.getState().notes.length % 4) * GRID * 2; // repeats step down and right
        const id = designStore.getState().addNote({ x: snap(at.x - 110 + offset), y: snap(at.y - 40 + offset) });
        // The note reaches the page a frame or two later (store → canvas effect → React Flow), and stays hidden until
        // React Flow has measured it, when focus() does nothing. So retry until the focus has actually landed.
        const focus = (tries: number) => {
          const box = document.querySelector<HTMLTextAreaElement>(`[aria-label="Note ${id}"]`);
          box?.focus();
          if (document.activeElement !== box && tries > 0) requestAnimationFrame(() => focus(tries - 1));
        };
        if (id) focus(10);
        return;
      }
      const slot = designStore.getState().nodes.length % 8; // a row of four, then a second row
      const id = designStore.getState().addNode(type, { x: snap(at.x - 470 + (slot % 4) * 260), y: snap(at.y - 140 + Math.floor(slot / 4) * 240) });
      if (id) designStore.getState().select({ kind: "node", id });
    });
  }, [register, screenToFlowPosition]);
  return null;
}

/** Why a saved or imported design couldn't be opened (D23b), every problem listed. */
function ProblemBanner() {
  const problem = useDesign((s) => s.problem);
  if (!problem) return null;
  return (
    <div role="alert" className="flex items-start gap-4 rounded-sheet border border-hot bg-hot-soft px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{problem.title}</p>
        <ul className="mt-1 max-h-[160px] overflow-auto text-[13px]">
          {problem.errors.map((e, i) => <li key={i}>{e}</li>)}
        </ul>
      </div>
      <button type="button" onClick={() => designStore.getState().setProblem(null)} className="h-[30px] rounded-sheet border border-pencil bg-sheet px-3 text-[13px] font-semibold hover:border-ink">
        Dismiss
      </button>
    </div>
  );
}

/** D24a: what is down right now, each with Restore, and Restore All. Results on the pad are given these failures. */
function FailureBanner() {
  const nodes = useDesign((s) => s.nodes);
  const failures = nodes.flatMap((n) =>
    n.type === "client" ? [] : n.killed ? [{ id: n.id, label: `${n.id} down`, primary: false }] : n.type === "sql" && n.primaryKilled ? [{ id: n.id, label: `${n.id} primary down`, primary: true }] : [],
  );
  if (failures.length === 0) return null;
  const { setKilled, setPrimaryKilled, restoreAll } = designStore.getState();
  const small = "h-[26px] rounded-sheet border border-pencil bg-sheet px-2 text-[12px] font-semibold hover:border-ink";
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-sheet border border-dashed border-down bg-sheet px-3 py-2">
      <p className="font-semibold">Failure test</p>
      <ul className="flex flex-wrap items-center gap-3">
        {failures.map((f) => (
          <li key={f.id} className="flex items-center gap-2">
            <span className="font-figures text-[13px]">{f.label}</span>
            <button type="button" className={small} onClick={() => (f.primary ? setPrimaryKilled(f.id, false) : setKilled(f.id, false))}>
              Restore
            </button>
          </li>
        ))}
      </ul>
      <p className="text-[12px] leading-4 text-pencil">Results, bottlenecks and fixes are given these failures.</p>
      {failures.length > 1 && (
        <button type="button" className={`${small} ml-auto`} onClick={restoreAll}>
          Restore all
        </button>
      )}
    </div>
  );
}
