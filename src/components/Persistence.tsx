"use client";

import { useReactFlow } from "@xyflow/react";
import { useEffect } from "react";
import { parseDocument, toDocument, type SavedDocument } from "../store/document";
import { decodeShare, encodeShare } from "../store/share";
import { createSaver, readSaved, SAVE_REFUSED } from "../store/storage";
import { designStore } from "../store/useDesign";
import type { Template } from "../templates";

const SAVE_DELAY_MS = 400;
const HOME = { x: 0, y: 0, zoom: 1 };

type SetViewport = ReturnType<typeof useReactFlow>["setViewport"];

/**
 * D27b: open a #d= share link. The fragment is removed first (no new history entry) so a reload doesn't ask again;
 * a pad with a design asks before it is replaced; the shared design opens read-only.
 */
async function openFromLink(setViewport: SetViewport) {
  const match = /^#d=(.*)$/.exec(window.location.hash);
  if (!match) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  const decoded = await decodeShare(match[1]!);
  const s = designStore.getState();
  if (!decoded.ok) {
    s.setProblem({ title: "This share link couldn't be opened. Your design is unchanged.", errors: decoded.errors.map((e) => e.message) });
    return;
  }
  const hasDesign = s.nodes.length > 0 || s.notes.length > 0;
  if (hasDesign && !window.confirm("Open the shared design? It replaces the design on your pad. Export yours first if you want to keep a copy.")) return;
  s.load({ ...decoded.doc, layout: { ...decoded.doc.layout, readOnly: true } });
  s.setProblem(null);
  void setViewport(decoded.doc.layout.viewport ?? HOME);
}

/**
 * D23c autosave: read the saved design once, then write after every change (debounced).
 * Nothing is written before the read, and a rejected save stays untouched until the user changes something.
 */
export function Autosave() {
  const { setViewport } = useReactFlow();
  useEffect(() => {
    const saved = readSaved(() => localStorage);
    if (!saved.ok) designStore.getState().setProblem(SAVE_REFUSED); // D23c: storage turned off ⇒ empty pad, said once
    else if (saved.text !== null) {
      const parsed = parseDocument(saved.text);
      if (parsed.ok) {
        designStore.getState().load(parsed.doc);
        if (parsed.doc.layout.viewport) void setViewport(parsed.doc.layout.viewport);
      } else {
        designStore.getState().setProblem({ title: "Your saved design couldn't be opened, so the pad starts empty. It is kept until you change something.", errors: parsed.errors.map((e) => e.message) });
      }
    }
    // D27b: a share link opens after the saved design has been read, so the question can name what it replaces.
    void openFromLink(setViewport);
    const onHash = () => void openFromLink(setViewport);
    window.addEventListener("hashchange", onHash);
    const save = createSaver(() => localStorage);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = designStore.subscribe((s, prev) => {
      if (s.settings === prev.settings && s.nodes === prev.nodes && s.edges === prev.edges && s.positions === prev.positions && s.viewport === prev.viewport && s.notes === prev.notes && s.readOnly === prev.readOnly) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (save(JSON.stringify(toDocument(designStore.getState()))) === "failed") designStore.getState().setProblem(SAVE_REFUSED);
      }, SAVE_DELAY_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("hashchange", onHash);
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
    /** D25a: a template is a saved document; it replaces the design (after a confirmation if there is one) and opens editable. */
    openTemplate(template: Template) {
      const s = designStore.getState();
      const hasDesign = s.nodes.length > 0 || s.notes.length > 0;
      if (hasDesign && !window.confirm(`Open the ${template.title} template? The current design will be replaced. Export it first if you want to keep a copy.`)) return;
      const parsed = parseDocument(JSON.stringify(template.document));
      if (parsed.ok) open(parsed.doc);
      else s.setProblem({ title: `The ${template.title} template couldn't be opened.`, errors: parsed.errors.map((e) => e.message) });
    },
    /** D27c: copy a link that carries the whole design. Returns whether it reached the clipboard. */
    async shareLink(): Promise<boolean> {
      const encoded = await encodeShare(toDocument(designStore.getState()));
      if (!encoded.ok) {
        designStore.getState().setProblem({ title: "No link made.", errors: encoded.errors.map((e) => e.message) });
        return false;
      }
      const url = `${window.location.origin}${window.location.pathname}#d=${encoded.payload}`;
      try {
        await navigator.clipboard.writeText(url);
        return true;
      } catch {
        window.prompt("Copy this link to share the design:", url); // clipboard refused: copy by hand
        return false;
      }
    },
    newDesign() {
      if (!window.confirm("Start a new design? The current one will be cleared. Export it first if you want to keep a copy.")) return;
      designStore.getState().reset();
      designStore.getState().setProblem(null);
      void setViewport(HOME);
    },
  };
}
