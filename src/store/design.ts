import { createStore } from "zustand/vanilla";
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
  cdn: "cdn",
  gateway: "gateway",
  objectStorage: "storage",
};

/** A fresh node of each type: one medium instance, a typical client, a primary-only database. */
function defaults(type: NodeType, id: string): ModelNode {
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
  selected: Selection;
  /** A design that couldn't be loaded or imported, and why. UI state; never saved. */
  problem: { title: string; errors: string[] } | null;
  addNode: (type: NodeType, at: Point) => string;
  moveNode: (id: string, to: Point) => void;
  updateNode: (id: string, patch: Record<string, number | string>) => void;
  deleteNode: (id: string) => void;
  /** Returns the new edge id, or null for a self-edge or a duplicate source → target. */
  connect: (source: string, target: string) => string | null;
  updateEdge: (id: string, patch: { ratio?: number; carries?: Carries }) => void;
  deleteEdge: (id: string) => void;
  select: (selection: Selection) => void;
  setViewport: (viewport: Viewport) => void;
  setProblem: (problem: DesignState["problem"]) => void;
  /** Replace the whole design with a loaded document (D23). */
  load: (doc: { model: Model; layout: { positions: Record<string, Point>; viewport: Viewport | null } }) => void;
  /** New design: empty pad, default settings (D23c). */
  reset: () => void;
}

const DEFAULT_SETTINGS: Settings = { totalUsers: 10_000, hopMs: 1, fastFailMs: 1 };

export const createDesignStore = () =>
  createStore<DesignState>()((set, get) => ({
    settings: DEFAULT_SETTINGS,
    nodes: [],
    edges: [],
    positions: {},
    viewport: null,
    selected: null,
    problem: null,

    addNode: (type, at) => {
      const taken = new Set(get().nodes.map((n) => n.id));
      let n = 1;
      while (taken.has(`${ID_PREFIX[type]}${n}`)) n++;
      const id = `${ID_PREFIX[type]}${n}`;
      set((s) => ({ nodes: [...s.nodes, defaults(type, id)], positions: { ...s.positions, [id]: at } }));
      return id;
    },
    moveNode: (id, to) => set((s) => ({ positions: { ...s.positions, [id]: to } })),
    updateNode: (id, patch) =>
      set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? ({ ...n, params: { ...n.params, ...patch } } as ModelNode) : n)) })),
    deleteNode: (id) =>
      set((s) => {
        const { [id]: _gone, ...positions } = s.positions;
        return {
          nodes: s.nodes.filter((n) => n.id !== id),
          edges: s.edges.filter((e) => e.source !== id && e.target !== id),
          positions,
          selected: s.selected?.id === id ? null : s.selected,
        };
      }),

    connect: (source, target) => {
      if (source === target || get().edges.some((e) => e.source === source && e.target === target)) return null;
      const id = `${source}->${target}`;
      set((s) => ({ edges: [...s.edges, { id, source, target, ratio: 1, carries: "both" }] }));
      return id;
    },
    updateEdge: (id, patch) => set((s) => ({ edges: s.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
    deleteEdge: (id) =>
      set((s) => ({ edges: s.edges.filter((e) => e.id !== id), selected: s.selected?.id === id ? null : s.selected })),

    select: (selected) => set({ selected }),
    setViewport: (viewport) => set({ viewport }),
    setProblem: (problem) => set({ problem }),
    load: ({ model, layout }) =>
      set({ settings: model.settings, nodes: model.nodes, edges: model.edges, positions: layout.positions, viewport: layout.viewport, selected: null }),
    reset: () => set({ settings: DEFAULT_SETTINGS, nodes: [], edges: [], positions: {}, viewport: null, selected: null }),
  }));

/** The engine's view of the design: settings, nodes and edges only. */
export function toModel({ settings, nodes, edges }: Pick<DesignState, "settings" | "nodes" | "edges">): Model {
  return { settings, nodes, edges };
}
