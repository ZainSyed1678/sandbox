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

/** One-line configuration (fits a 160px card), e.g. "2 × medium", "large + 3 replicas", "6/min · 80% reads". */
export function configLine(node: ModelNode): string {
  switch (node.type) {
    case "client":
      return `${node.params.requestsPerUserPerMin}/min · ${Math.round(node.params.readRatio * 100)}% reads`;
    case "dns":
      return "managed";
    case "sql":
      return `${SIZE[node.params.size]}${node.params.readReplicas ? ` + ${node.params.readReplicas} replicas` : ""}`;
    default:
      return `${node.params.instances} × ${SIZE[node.params.size]}`;
  }
}
