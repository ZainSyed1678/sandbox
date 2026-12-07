import { useStore } from "zustand";
import { analyze } from "../engine/analyze";
import type { Model, Result } from "../engine/types";
import { createDesignStore, toModel, type DesignState } from "./design";

/** The one design being edited in this tab. */
export const designStore = createDesignStore();

export function useDesign<T>(selector: (state: DesignState) => T): T {
  return useStore(designStore, selector);
}

/**
 * The analysis of the current design, run once per change to nodes, edges or settings.
 * Moving a card or selecting something reuses the last result, so every card and panel shares one run.
 */
let last: { nodes: DesignState["nodes"]; edges: DesignState["edges"]; settings: DesignState["settings"]; model: Model; result: Result } | null = null;
export function analysisOf(s: DesignState): { model: Model; result: Result } {
  if (!last || last.nodes !== s.nodes || last.edges !== s.edges || last.settings !== s.settings) {
    const model = toModel(s);
    last = { nodes: s.nodes, edges: s.edges, settings: s.settings, model, result: analyze(model) };
  }
  return last;
}

export const useAnalysis = () => useDesign(analysisOf);
