// D38(b): the AI's submit_design list becomes a D23 document, or the problems to send back.
import { z } from "zod";
import { byId } from "../engine/order";
import { BEHAVIOUR } from "../engine/registry";
import { defaults, type NodeType } from "../store/design";
import { COLUMN_GAP, parseDocument, ROW_GAP, type SavedDocument } from "../store/document";
import type { Wanted } from "./checks";

const MAX_NODES = 20;
const MAX_EDGES = 40;
const CLIENT = "client1";

// Lenient on values (the engine's schema judges those, with its own sentences); unknown keys such as
// `killed` or `params` are dropped. Only the keys D38(b) lists reach the design.
const Draft = z.object({
  nodes: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      size: z.unknown().optional(),
      instances: z.unknown().optional(),
      hitRate: z.unknown().optional(),
      readReplicas: z.unknown().optional(),
      shards: z.unknown().optional(),
      failover: z.unknown().optional(),
      fallback: z.unknown().optional(),
    }),
  ),
  edges: z.array(z.object({ from: z.string(), to: z.string(), carries: z.unknown().optional(), ratio: z.unknown().optional() })),
});
type DraftNode = z.infer<typeof Draft>["nodes"][number];
const GIVEN = ["size", "instances", "hitRate", "readReplicas", "shards", "failover", "fallback"] as const;

export function buildDraft(args: string, wanted: Wanted): { ok: true; doc: SavedDocument } | { ok: false; problems: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(args);
  } catch {
    return { ok: false, problems: ["The design isn't valid JSON."] };
  }
  const parsed = Draft.safeParse(raw);
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => i.path.join(".") || "the top level").join(", ");
    return { ok: false, problems: [`The design should be { nodes: […], edges: […] }, each node with an id and a type, each edge with from and to (wrong: ${where}).`] };
  }
  const { nodes, edges } = parsed.data;

  const problems: string[] = [];
  if (nodes.length > MAX_NODES) problems.push(`A draft has at most ${MAX_NODES} components; this has ${nodes.length}.`);
  if (edges.length > MAX_EDGES) problems.push(`A draft has at most ${MAX_EDGES} connections; this has ${edges.length}.`);
  if (!nodes.some((n) => n.id === CLIENT && n.type === "client")) problems.push(`The design needs one client, with the id ${CLIENT}.`);
  for (const n of nodes) if (n.type === "client" && n.id !== CLIENT) problems.push(`Only ${CLIENT} can be a client; ${n.id} is one too.`);
  if (problems.length) return { ok: false, problems };

  const model = {
    settings: { totalUsers: wanted.users, hopMs: 1, fastFailMs: 1 },
    nodes: nodes.map(toNode),
    edges: edges.map((e, i) => ({ id: `e${i + 1}`, source: e.from, target: e.to, ratio: e.ratio ?? 1, carries: e.carries ?? "both" })),
  };
  const loaded = parseDocument(JSON.stringify({ version: 1, model, layout: { positions: layout(nodes, edges) } }));
  return loaded.ok ? { ok: true, doc: loaded.doc } : { ok: false, problems: loaded.errors.map((e) => e.message) };
}

/** The editor's defaults for a new part, then what the AI gave. The client is always code's (D38a). */
function toNode(n: DraftNode): unknown {
  if (n.type === "client") return defaults("client", n.id);
  const base = isNodeType(n.type) ? (defaults(n.type, n.id).params as Record<string, unknown>) : {};
  const given = Object.fromEntries(GIVEN.filter((k) => n[k] !== undefined).map((k) => [k, n[k]]));
  return { id: n.id, type: n.type, params: { ...base, ...given } };
}

const isNodeType = (t: string): t is NodeType => Object.hasOwn(BEHAVIOUR, t);

/** Columns by the fewest connections from client1; rows by ascending id; parts it can't reach go after the last column. */
function layout(nodes: DraftNode[], edges: { from: string; to: string }[]): Record<string, { x: number; y: number }> {
  const depth = new Map<string, number>([[CLIENT, 0]]);
  for (let frontier = [CLIENT]; frontier.length; ) {
    const next: string[] = [];
    for (const e of edges) {
      if (frontier.includes(e.from) && !depth.has(e.to)) {
        depth.set(e.to, depth.get(e.from)! + 1);
        next.push(e.to);
      }
    }
    frontier = next;
  }
  const last = Math.max(...depth.values());
  const columns = new Map<number, string[]>();
  for (const { id } of nodes) {
    const c = depth.get(id) ?? last + 1;
    columns.set(c, [...(columns.get(c) ?? []), id]);
  }
  const positions: Record<string, { x: number; y: number }> = {};
  for (const [c, ids] of columns) ids.sort(byId).forEach((id, row) => (positions[id] = { x: c * COLUMN_GAP, y: row * ROW_GAP }));
  return positions;
}
