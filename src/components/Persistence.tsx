"use client";

import { useReactFlow } from "@xyflow/react";
import { useEffect } from "react";
import { parseDocument, toDocument, type SavedDocument } from "../store/document";
import { designStore } from "../store/useDesign";

const KEY = "sds:design";
const SAVE_DELAY_MS = 400;
const HOME = { x: 0, y: 0, zoom: 1 };

/**
 * D23c autosave: read the saved design once, then write after every change (debounced).
 * Nothing is written before the read, and a rejected save stays untouched until the user changes something.
 */
export function Autosave() {
  const { setViewport } = useReactFlow();
  useEffect(() => {
    const text = localStorage.getItem(KEY);
    if (text !== null) {
      const parsed = parseDocument(text);
      if (parsed.ok) {
        designStore.getState().load(parsed.doc);
        if (parsed.doc.layout.viewport) void setViewport(parsed.doc.layout.viewport);
      } else {
        designStore.getState().setProblem({ title: "Your saved design couldn't be opened, so the pad starts empty. It is kept until you change something.", errors: parsed.errors.map((e) => e.message) });
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = designStore.subscribe((s, prev) => {
      if (s.settings === prev.settings && s.nodes === prev.nodes && s.edges === prev.edges && s.positions === prev.positions && s.viewport === prev.viewport && s.notes === prev.notes && s.readOnly === prev.readOnly) return;
      clearTimeout(timer);
      timer = setTimeout(() => localStorage.setItem(KEY, JSON.stringify(toDocument(designStore.getState()))), SAVE_DELAY_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [setViewport]);
  return null;
}

/** Export, Import and New design for the top bar. */
export function useDocumentActions() {
  const { setViewport } = useReactFlow();
  const open = (doc: SavedDocument) => {
    designStore.getState().load(doc);
    designStore.getState().setProblem(null);
    void setViewport(doc.layout.viewport ?? HOME);
  };
  return {
    exportDesign() {
      const blob = new Blob([JSON.stringify(toDocument(designStore.getState()), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "design.json";
      a.click();
      URL.revokeObjectURL(url);
    },
    async importFile(file: File) {
      const parsed = parseDocument(await file.text());
      if (parsed.ok) open(parsed.doc);
      else designStore.getState().setProblem({ title: `${file.name} couldn't be imported. Your design is unchanged.`, errors: parsed.errors.map((e) => e.message) });
    },
    newDesign() {
      if (!window.confirm("Start a new design? The current one will be cleared. Export it first if you want to keep a copy.")) return;
      designStore.getState().reset();
      designStore.getState().setProblem(null);
      void setViewport(HOME);
    },
  };
}
