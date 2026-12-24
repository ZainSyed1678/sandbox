"use client";

import { useReactFlow } from "@xyflow/react";
import { useEffect } from "react";
import { parseDocument, toDocument, type SavedDocument } from "../store/document";
import { decodeShare, encodeShare } from "../store/share";
import { takeHandoff } from "../store/handoff";
import { createSaver, readSaved, SAVE_REFUSED } from "../store/storage";
import { parseProgress, SCENARIO_KEY } from "../store/scenario";
import { scenarioStore } from "../store/useScenario";
import { SCENARIOS } from "../scenarios";
import type { Scenario } from "../scenarios/scenarios";
import { designStore } from "../store/useDesign";
import type { Template } from "../templates";
import { asDraft, draftStore } from "../agents/useDraft";
import { addLessons, clearLessons, readLessons } from "../store/lessonProgress";
import { LINK_KEY, parseLink } from "../store/cloud";
import { account, cloud } from "../store/useAccount";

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
  scenarioStore.getState().leave(); // D28d: opening another design ends a scenario
  void setViewport(decoded.doc.layout.viewport ?? HOME);
}

/**
 * D29d/f: a lesson sent from /learn. Read once and removed; a pad with a design asks first; opens editable and ends any scenario.
 */
function openFromLesson(setViewport: SetViewport) {
  const text = takeHandoff(() => sessionStorage);
  if (text === null) return;
  const parsed = parseDocument(text);
  const s = designStore.getState();
  if (!parsed.ok) {
    s.setProblem({ title: "The lesson's design couldn't be opened. Your design is unchanged.", errors: parsed.errors.map((e) => e.message) });
    return;
  }
  const hasDesign = s.nodes.length > 0 || s.notes.length > 0;
  if (hasDesign && !window.confirm("Open the lesson's design? It replaces the design on your pad. Export yours first if you want to keep a copy.")) return;
  s.load({ ...parsed.doc, layout: { ...parsed.doc.layout, readOnly: false } });
  s.setProblem(null);
  scenarioStore.getState().leave();
  void setViewport(parsed.doc.layout.viewport ?? HOME);
}

/**
 * D23c autosave: read the saved design once, then write after every change (debounced).
 * Nothing is written before the read, and a rejected save stays untouched until the user changes something.
 */
export function Autosave() {
  const { setViewport, viewportInitialized } = useReactFlow();
  useEffect(() => {
    if (!viewportInitialized) return; // before this, React Flow drops the saved view
    const saved = readSaved(() => localStorage);
    const link = readSaved(() => localStorage, LINK_KEY);
    if (!saved.ok) designStore.getState().setProblem(SAVE_REFUSED); // D23c: storage turned off ⇒ empty pad, said once
    else if (saved.text !== null) {
      const parsed = parseDocument(saved.text);
      if (parsed.ok) {
        designStore.getState().load(parsed.doc);
        if (link.ok) cloud.opened(parseLink(link.text)); // D42e: Save still goes to the same cloud design after a reload
        if (parsed.doc.layout.viewport) void setViewport(parsed.doc.layout.viewport);
      } else {
        designStore.getState().setProblem({ title: "Your saved design couldn't be opened, so the pad starts empty. It is kept until you change something.", errors: parsed.errors.map((e) => e.message) });
      }
    }
    // D28d: scenario progress, read leniently and saved on every change.
    const progress = readSaved(() => localStorage, SCENARIO_KEY);
    if (progress.ok && progress.text !== null) scenarioStore.getState().restore(parseProgress(progress.text, SCENARIOS));
    const saveProgress = createSaver(() => localStorage, SCENARIO_KEY);
    const unsubscribeProgress = scenarioStore.subscribe(({ active, finished }) => {
      if (saveProgress(JSON.stringify({ active, finished })) === "failed") designStore.getState().setProblem(SAVE_REFUSED);
      void account.sync();
    });
    const saveLink = createSaver(() => localStorage, LINK_KEY);
    const unsubscribeLink = cloud.store.subscribe((s) => void saveLink(JSON.stringify(s.link)));
    // D42f: progress follows the account, now that this browser's own has been read.
    account.follow({
      read: () => ({ scenario: scenarioStore.getState().finished, lesson: readLessons(() => localStorage) }),
      add: ({ scenario, lesson }) => {
        scenarioStore.setState((s) => ({ finished: SCENARIOS.map((x) => x.id).filter((id) => s.finished.includes(id) || scenario.includes(id)).sort() }));
        addLessons(() => localStorage, lesson, []);
      },
      clear: () => {
        scenarioStore.setState({ finished: [] });
        clearLessons(() => localStorage);
      },
    });
    // D27b, D29d: a share link or a lesson opens after the saved design has been read, so the question can name what it replaces.
    openFromLesson(setViewport);
    void openFromLink(setViewport);
    const onHash = () => void openFromLink(setViewport);
    window.addEventListener("hashchange", onHash);
    const save = createSaver(() => localStorage);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = designStore.subscribe((s, prev) => {
      if (s.settings === prev.settings && s.nodes === prev.nodes && s.edges === prev.edges && s.positions === prev.positions && s.viewport === prev.viewport && s.notes === prev.notes && s.readOnly === prev.readOnly) return;
      if (draftStore.getState().kept) return clearTimeout(timer); // D38(e): a previewed draft is never saved over the student's design
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (save(JSON.stringify(toDocument(designStore.getState()))) === "failed") designStore.getState().setProblem(SAVE_REFUSED);
      }, SAVE_DELAY_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
      unsubscribeProgress();
      unsubscribeLink();
      account.follow(null);
      window.removeEventListener("hashchange", onHash);
    };
  }, [setViewport, viewportInitialized]);
  return null;
}

/** Export, Import and New design for the top bar. */
export function useDocumentActions() {
  const { setViewport } = useReactFlow();
  const show = (doc: SavedDocument) => {
    designStore.getState().load(doc);
    designStore.getState().setProblem(null);
    void setViewport(doc.layout.viewport ?? HOME);
  };
  /** Another design replaces the pad: any scenario ends (D28d). */
  const open = (doc: SavedDocument) => {
    scenarioStore.getState().leave();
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
    /** D42e: a design from the account, read like any untrusted file. */
    openCloud(name: string, document: string): "opened" | "declined" | "refused" {
      const s = designStore.getState();
      const hasDesign = s.nodes.length > 0 || s.notes.length > 0;
      if (hasDesign && !window.confirm(`Open “${name}”? The design on your pad will be replaced. Save or export it first if you want to keep a copy.`)) return "declined";
      const parsed = parseDocument(document);
      if (parsed.ok) open(parsed.doc);
      else s.setProblem({ title: `“${name}” couldn't be opened. Your design is unchanged.`, errors: parsed.errors.map((e) => e.message) });
      return parsed.ok ? "opened" : "refused";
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
    /** D28d: confirm if the pad has a design, open the start document editable, begin at step 1. */
    openScenario(scenario: Scenario) {
      const s = designStore.getState();
      const hasDesign = s.nodes.length > 0 || s.notes.length > 0;
      if (hasDesign && !window.confirm(`Start the ${scenario.title} scenario? The current design will be replaced. Export it first if you want to keep a copy.`)) return;
      const parsed = parseDocument(JSON.stringify(scenario.start));
      if (!parsed.ok) {
        s.setProblem({ title: `The ${scenario.title} scenario couldn't be opened.`, errors: parsed.errors.map((e) => e.message) });
        return;
      }
      show({ ...parsed.doc, layout: { ...parsed.doc.layout, readOnly: false } });
      scenarioStore.getState().start(scenario.id);
    },
    /** D28d: keep the student's design, open the reference solution read-only. */
    compareSolution(scenario: Scenario) {
      const parsed = parseDocument(JSON.stringify(scenario.solution));
      if (!parsed.ok) return;
      scenarioStore.getState().compare(toDocument(designStore.getState()));
      show({ ...parsed.doc, layout: { ...parsed.doc.layout, readOnly: true } });
    },
    /** D28d: put the student's design back exactly as it was. */
    backToMine() {
      const kept = scenarioStore.getState().back();
      if (kept) show(kept);
    },
    /** D38(e): a draft opens read-only over the pad; the draft store keeps the student's design. */
    showDraft(doc: SavedDocument) {
      asDraft(() => show(doc));
    },
    /** D38(e): Use this design: the draft stays and becomes editable. */
    acceptDraft() {
      draftStore.getState().use();
      designStore.getState().setReadOnly(false);
    },
    /** D38(e): Keep mine: the student's design back exactly as it was. */
    keepMine() {
      const kept = draftStore.getState().keep();
      if (kept) asDraft(() => show(kept));
    },
    newDesign() {
      if (!window.confirm("Start a new design? The current one will be cleared. Export it first if you want to keep a copy.")) return;
      scenarioStore.getState().leave();
      designStore.getState().reset();
      designStore.getState().setProblem(null);
      void setViewport(HOME);
    },
  };
}
