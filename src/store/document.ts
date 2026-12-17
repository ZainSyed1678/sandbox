// D23: the saved document (D11b) — what autosave, Export and Import read and write.
import { validateSchema } from "../engine/schema";
import type { Issue, Model } from "../engine/types";
import type { DesignState, Note, Point, Viewport } from "./design";

export const DOCUMENT_VERSION = 1;
const GRID = 20;
export const ROW_GAP = 240; // a card plus its worked line and SPOF mark
export const COLUMN_GAP = 260;

export interface SavedDocument {
  version: typeof DOCUMENT_VERSION;
  model: Model;
  /** Visual state only; analysis never reads it (D11b). */
  layout: { positions: Record<string, Point>; viewport: Viewport | null; notes: Note[]; readOnly: boolean };
}

export interface LoadIssue {
  code: Issue["code"] | "NOT_JSON" | "UNSUPPORTED_VERSION";
  message: string;
}

export function toDocument(s: Pick<DesignState, "settings" | "nodes" | "edges" | "positions" | "viewport" | "notes" | "readOnly">): SavedDocument {
  return {
    version: DOCUMENT_VERSION,
    model: { settings: s.settings, nodes: s.nodes, edges: s.edges },
    layout: { positions: s.positions, viewport: s.viewport, notes: s.notes, readOnly: s.readOnly },
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const snap = (v: number) => Math.round(v / GRID) * GRID;

/** D23b: parse untrusted text (a file, localStorage). Rejects what the editor can't draw; loads everything else. */
export function parseDocument(text: string): { ok: true; doc: SavedDocument } | { ok: false; errors: LoadIssue[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: [{ code: "NOT_JSON", message: "Not a saved design: it isn't valid JSON." }] };
  }
  if (!isRecord(raw) || raw.version !== DOCUMENT_VERSION) {
    const version = isRecord(raw) && "version" in raw ? ` (version ${JSON.stringify(raw.version)})` : "";
    return { ok: false, errors: [{ code: "UNSUPPORTED_VERSION", message: `Not a version ${DOCUMENT_VERSION} saved design${version}.` }] };
  }
  if (!("model" in raw)) return { ok: false, errors: [{ code: "INVALID_FIELD", message: "No model: the saved design has no settings, components or connections." }] };

  // D11 stages 1–2, then the two stage-3 checks the editor needs (duplicates, missing endpoints).
  const schema = validateSchema(raw.model);
  const errors: LoadIssue[] = schema.errors.map(({ code, message }) => ({ code, message }));
  const seen = new Set<string>();
  for (const id of schema.knownNodeIds) {
    if (seen.has(id)) errors.push({ code: "DUPLICATE_ID", message: `Two components share the id "${id}".` });
    seen.add(id);
  }
  const edgeIds = new Set<string>();
  for (const e of schema.edges) {
    if (edgeIds.has(e.id)) errors.push({ code: "DUPLICATE_ID", message: `Two connections share the id "${e.id}".` });
    edgeIds.add(e.id);
    const missing = [e.source, e.target].filter((id) => !seen.has(id));
    if (missing.length) errors.push({ code: "DANGLING_EDGE", message: `Connection "${e.id}" points to a component that doesn't exist: ${missing.join(", ")}.` });
  }
  if (errors.length > 0 || !schema.settings) return { ok: false, errors };

  const model: Model = { settings: schema.settings, nodes: schema.nodes, edges: schema.edges };
  const layout = isRecord(raw.layout) ? raw.layout : {};
  return {
    ok: true,
    doc: {
      version: DOCUMENT_VERSION,
      model,
      layout: { positions: positionsFor(model, layout.positions), viewport: viewportOf(layout.viewport), notes: notesOf(layout.notes), readOnly: layout.readOnly === true },
    },
  };
}

/** Saved positions for known nodes; the rest go in a row below the lowest placed card (D23c). */
function positionsFor(model: Model, saved: unknown): Record<string, Point> {
  const positions: Record<string, Point> = {};
  const unplaced: string[] = [];
  for (const { id } of model.nodes) {
    const p = isRecord(saved) ? saved[id] : undefined;
    if (isRecord(p) && isFiniteNumber(p.x) && isFiniteNumber(p.y)) positions[id] = { x: p.x, y: p.y };
    else unplaced.push(id);
  }
  const ys = Object.values(positions).map((p) => p.y);
  const row = ys.length ? snap(Math.max(...ys)) + ROW_GAP : 0;
  unplaced.forEach((id, i) => (positions[id] = { x: i * COLUMN_GAP, y: row }));
  return positions;
}

function viewportOf(v: unknown): Viewport | null {
  return isRecord(v) && isFiniteNumber(v.x) && isFiniteNumber(v.y) && isFiniteNumber(v.zoom) && v.zoom > 0 ? { x: v.x, y: v.y, zoom: v.zoom } : null;
}

/** D24c: well-formed notes only; a malformed one is dropped, like a stray position. */
function notesOf(v: unknown): Note[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((n): n is Note => isRecord(n) && typeof n.id === "string" && typeof n.text === "string" && isFiniteNumber(n.x) && isFiniteNumber(n.y))
    .map(({ id, text, x, y }) => ({ id, text, x, y }));
}
