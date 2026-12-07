import type { ModelNode } from "../engine/types";
import type { NodeType } from "../store/design";

/** What the palette and the cards say about each component (D8, D22 limits in the notes). */
export const CATALOG: Record<NodeType, { label: string; family: Family; note: string }> = {
  client: { label: "Client", family: "traffic", note: "Users sending requests" },
  dns: { label: "DNS", family: "traffic", note: "Splits traffic by weight; adds no wait" },
  lb: { label: "Load balancer", family: "traffic", note: "Splits traffic; skips failed targets" },
  cdn: { label: "CDN", family: "traffic", note: "Edge cache for reads; no regions modelled" },
  gateway: { label: "API gateway", family: "traffic", note: "One processing hop; no auth or throttling" },
  api: { label: "API server", family: "compute", note: "Handles requests" },
  worker: { label: "Worker", family: "compute", note: "Processes queued jobs" },
  sql: { label: "SQL database", family: "data", note: "One primary; optional read replicas" },
  nosql: { label: "NoSQL store", family: "data", note: "Sharded evenly across instances" },
  cache: { label: "Cache", family: "data", note: "Answers reads it has; misses go on" },
  objectStorage: { label: "Object storage", family: "data", note: "Files and blobs; a leaf" },
  queue: { label: "Queue", family: "messaging", note: "Holds work for consumers" },
};

export type Family = "traffic" | "compute" | "data" | "messaging";
export const FAMILIES: { family: Family; label: string }[] = [
  { family: "traffic", label: "Traffic" },
  { family: "compute", label: "Compute" },
  { family: "data", label: "Data" },
  { family: "messaging", label: "Messaging" },
];

const SIZE = { S: "small", M: "medium", L: "large" } as const;

/** One-line configuration, e.g. "2 × medium", "large + 3 replicas", "hit rate 80%". */
export function configLine(node: ModelNode): string {
  switch (node.type) {
    case "client":
      return `${Math.round(node.params.readRatio * 100)}% reads · ${node.params.requestsPerUserPerMin}/min per user`;
    case "dns":
      return "managed";
    case "sql":
      return `${SIZE[node.params.size]}${node.params.readReplicas ? ` + ${node.params.readReplicas} replicas` : ", no replicas"}`;
    case "cache":
    case "cdn":
      return `${node.params.instances} × ${SIZE[node.params.size]} · ${Math.round(node.params.hitRate * 100)}% hits`;
    default:
      return `${node.params.instances} × ${SIZE[node.params.size]}`;
  }
}

/** Family glyphs, 20px line drawings (DESIGN.md: one glyph per family). */
export function Glyph({ family, className = "" }: { family: Family; className?: string }) {
  const common = { width: 20, height: 20, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.25, "aria-hidden": true, className };
  switch (family) {
    case "traffic":
      return <svg {...common}><path d="M3 10h14M13 6l4 4-4 4" /></svg>;
    case "compute":
      return <svg {...common}><rect x="3" y="4" width="14" height="12" /><path d="M3 8h14M6 12h4" /></svg>;
    case "data":
      return <svg {...common}><ellipse cx="10" cy="5" rx="7" ry="2.5" /><path d="M3 5v10c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V5M3 10c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /></svg>;
    case "messaging":
      return <svg {...common}><path d="M3 5h14M3 10h14M3 15h14M6 5v10M10 5v10M14 5v10" /></svg>;
  }
}
