import { createStore } from "zustand/vanilla";
import { changedAssumptions, isSized, type AssumptionKey, type Assumptions } from "../engine/figures";
import type { Carries, Edge, Model, ModelNode, Settings } from "../engine/types";

export type NodeType = ModelNode["type"];
export interface Point {
  x: number;
  y: number;
}
export type Selection = { kind: "node" | "edge"; id: string } | null;
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}
/** A text note pinned to the pad (D24c). Visual only; analysis never reads it. */
export interface Note {
  id: string;
  text: string;
  x: number;
  y: number;
}

/** Short id prefixes; an id is prefix + the lowest free number ("api1", "db2"). */
export const ID_PREFIX: Record<NodeType, string> = {
  client: "client",
  dns: "dns",
  lb: "lb",
  api: "api",
  worker: "worker",
  queue: "queue",
  cache: "cache",
  sql: "db",
  nosql: "nosql",
  search: "search",
  cdn: "cdn",
  gateway: "gateway",
  objectStorage: "storage",
  external: "ext",
  topic: "topic",
  limiter: "limiter",
};

/** The lowest free `prefix + n` id. */
export function freeId(prefix: string, ids: string[]): string {
  const taken = new Set(ids);
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** The node with a kill flag set, or with the key removed so a restored node equals the original (D24a). */
function withFlag(node: ModelNode, flag: "killed" | "primaryKilled", on: boolean): ModelNode {
  const { [flag]: _old, ...rest } = node as ModelNode & { killed?: boolean; primaryKilled?: boolean };
  return (on ? { ...rest, [flag]: true } : rest) as ModelNode;
}

/** D40b: the node with only the assumptions that differ from its part's defaults; the key goes when none do. */
function withAssumptions(node: ModelNode, own: Assumptions): ModelNode {
  if (!isSized(node)) return node;
  const { assumptions: _old, ...params } = node.params;
  const changed = changedAssumptions({ ...node, params: { ...params, assumptions: own } } as ModelNode);
  return { ...node, params: changed.length ? { ...params, assumptions: Object.fromEntries(changed.map((k) => [k, own[k]])) } : params } as ModelNode;
}

/** A fresh node of each type: one medium instance, a typical client, a primary-only database. */
export function defaults(type: NodeType, id: string): ModelNode {
  switch (type) {
    case "client":
      return { id, type, params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
    case "dns":
      return { id, type, params: {} };
    case "sql":
      return { id, type, params: { size: "M", readReplicas: 0, replicationCost: 1 } };
    case "cache":
      return { id, type, params: { instances: 1, size: "M", hitRate: 0.8 } };
    case "cdn":
      return { id, type, params: { instances: 1, size: "M", hitRate: 0.9 } };
    case "limiter":
      return { id, type, params: { limit: 1000, latencyMs: 1, monthlyUsd: 20 } };
    case "external":
      return { id, type, params: { limit: 100, latencyMs: 200, monthlyUsd: 0 } };
    default:
      return { id, type, params: { instances: 1, size: "M" } };
  }
}

export interface DesignState {
  settings: Settings;
  nodes: ModelNode[];
  edges: Edge[];
  /** Canvas only; never part of the engine model. */
  positions: Record<string, Point>;
  /** Canvas pan and zoom; null ⇒ React Flow's default view. */
  viewport: Viewport | null;
  notes: Note[];
  /** D24b: while on, design edits are refused; users, kills and selection still work. */
  readOnly: boolean;
  selected: Selection;
  /** Goes up each time another design replaces this one (load, reset). UI state; never saved. */
  opened: number;
  /** A design that couldn't be loaded or imported, and why. UI state; never saved. */
  problem: { title: string; errors: string[] } | null;
  /** Returns the new id, or null when read-only. */
  addNode: (type: NodeType, at: Point) => string | null;
  moveNode: (id: string, to: Point) => void;
  updateNode: (id: string, patch: Record<string, number | string | boolean>) => void;
  /** D40b: one of a part's assumptions; back at its default, it is no longer saved. */
  setAssumption: (id: string, key: AssumptionKey, value: number) => void;
  resetAssumptions: (id: string) => void;
  deleteNode: (id: string) => void;
  /** Returns the new edge id, or null for a self-edge, a duplicate source → target, or read-only. */
  connect: (source: string, target: string) => string | null;
  updateEdge: (id: string, patch: { ratio?: number; carries?: Carries }) => void;
  deleteEdge: (id: string) => void;
  select: (selection: Selection) => void;
  setUsers: (totalUsers: number) => void;
  /** D24a: kill or restore a non-client node; on SQL, kill or restore just the primary. */
  setKilled: (id: string, killed: boolean) => void;
  setPrimaryKilled: (id: string, killed: boolean) => void;
  restoreAll: () => void;
  setReadOnly: (readOnly: boolean) => void;
  /** D24c notes; addNote returns the new id, or null when read-only. */
  addNote: (at: Point) => string | null;
  updateNote: (id: string, text: string) => void;
  moveNote: (id: string, to: Point) => void;
  deleteNote: (id: string) => void;
  setViewport: (viewport: Viewport) => void;
  setProblem: (problem: DesignState["problem"]) => void;
  /** Replace the whole design with a loaded document (D23). */
  load: (doc: { model: Model; layout: { positions: Record<string, Point>; viewport: Viewport | null; notes: Note[]; readOnly: boolean } }) => void;
  /** New design: empty pad, default settings (D23c). */
  reset: () => void;
}

const DEFAULT_SETTINGS: Settings = { totalUsers: 10_000, hopMs: 1, fastFailMs: 1 };

export const createDesignStore = () =>
  createStore<DesignState>()((set, get) => {
    /** A design edit: ignored while read-only (D24b). */
    const edit = (change: (s: DesignState) => Partial<DesignState>) => {
      if (!get().readOnly) set(change);
    };
    const flag = (id: string, name: "killed" | "primaryKilled", on: boolean, applies: (n: ModelNode) => boolean) => {
      if (get().nodes.some((n) => n.id === id && applies(n))) set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? withFlag(n, name, on) : n)) }));
    };
    return {
    settings: DEFAULT_SETTINGS,
    nodes: [],
    edges: [],
    positions: {},
    viewport: null,
    notes: [],
    readOnly: false,
    selected: null,
    opened: 0,
    problem: null,

    addNode: (type, at) => {
      if (get().readOnly) return null;
      const id = freeId(ID_PREFIX[type], get().nodes.map((n) => n.id));
      set((s) => ({ nodes: [...s.nodes, defaults(type, id)], positions: { ...s.positions, [id]: at } }));
      return id;
    },
    moveNode: (id, to) => edit((s) => ({ positions: { ...s.positions, [id]: to } })),
    updateNode: (id, patch) =>
      edit((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? ({ ...n, params: { ...n.params, ...patch } } as ModelNode) : n)) })),
    setAssumption: (id, key, value) =>
      edit((s) => ({ nodes: s.nodes.map((n) => (n.id === id && isSized(n) ? withAssumptions(n, { ...n.params.assumptions, [key]: value }) : n)) })),
    resetAssumptions: (id) => edit((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? withAssumptions(n, {}) : n)) })),
    deleteNode: (id) =>
      edit((s) => {
        const { [id]: _gone, ...positions } = s.positions;
        return {
          nodes: s.nodes.filter((n) => n.id !== id),
          edges: s.edges.filter((e) => e.source !== id && e.target !== id),
          positions,
          selected: s.selected?.id === id ? null : s.selected,
        };
      }),

    connect: (source, target) => {
      if (get().readOnly || source === target || get().edges.some((e) => e.source === source && e.target === target)) return null;
      const id = `${source}->${target}`;
      set((s) => ({ edges: [...s.edges, { id, source, target, ratio: 1, carries: "both" }] }));
      return id;
    },
    updateEdge: (id, patch) => edit((s) => ({ edges: s.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
    deleteEdge: (id) =>
      edit((s) => ({ edges: s.edges.filter((e) => e.id !== id), selected: s.selected?.id === id ? null : s.selected })),

    select: (selected) => set({ selected }),
    setUsers: (totalUsers) => set((s) => ({ settings: { ...s.settings, totalUsers } })),
    setKilled: (id, killed) => flag(id, "killed", killed, (n) => n.type !== "client"),
    setPrimaryKilled: (id, killed) => flag(id, "primaryKilled", killed, (n) => n.type === "sql"),
    restoreAll: () => set((s) => ({ nodes: s.nodes.map((n) => withFlag(withFlag(n, "killed", false), "primaryKilled", false)) })),
    setReadOnly: (readOnly) => set({ readOnly }),

    addNote: (at) => {
      if (get().readOnly) return null;
      const id = freeId("note", get().notes.map((n) => n.id));
      set((s) => ({ notes: [...s.notes, { id, text: "", ...at }] }));
      return id;
    },
    updateNote: (id, text) => edit((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, text } : n)) })),
    moveNote: (id, to) => edit((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, ...to } : n)) })),
    deleteNote: (id) => edit((s) => ({ notes: s.notes.filter((n) => n.id !== id) })),

    setViewport: (viewport) => set({ viewport }),
    setProblem: (problem) => set({ problem }),
    load: ({ model, layout }) =>
      set((s) => ({ settings: model.settings, nodes: model.nodes, edges: model.edges, ...layout, selected: null, opened: s.opened + 1 })),
    reset: () => set((s) => ({ settings: DEFAULT_SETTINGS, nodes: [], edges: [], positions: {}, viewport: null, notes: [], readOnly: false, selected: null, opened: s.opened + 1 })),
    };
  });

/** The engine's view of the design: settings, nodes and edges only. */
export function toModel({ settings, nodes, edges }: Pick<DesignState, "settings" | "nodes" | "edges">): Model {
  return { settings, nodes, edges };
}
