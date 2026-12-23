// D38(g), D40m: 35 fixed descriptions for the design generator. Each carries a reference design, in the
// submit_design format, that passes every check (evals/drafts.test.ts), so no target is impossible.
// Traffic is code's: users ÷ 10 req/s, 80% reads (D38a). Capacities and prices: the registry.
import type { Wanted } from "../src/agents/checks";

interface Node {
  id: string;
  type: string;
  size?: "S" | "M" | "L";
  instances?: number;
  hitRate?: number;
  readReplicas?: number;
  failover?: boolean;
  fallback?: boolean;
  shards?: number;
}
interface Link {
  from: string;
  to: string;
  carries?: "both" | "reads" | "writes";
  ratio?: number;
}
export interface DraftCase {
  id: string;
  description: string;
  wanted: Wanted;
  reference: { nodes: Node[]; edges: Link[] };
}

const client: Node = { id: "client1", type: "client" };
const part = (id: string, type: string, size: Node["size"], more: Omit<Node, "id" | "type" | "size"> = {}): Node => ({ id, type, ...(size ? { size } : {}), ...more });
const link = (from: string, to: string, more: Omit<Link, "from" | "to"> = {}): Link => ({ from, to, ...more });
const plain = (users: number): Wanted => ({ users, highAvailability: false });
const available = (users: number): Wanted => ({ users, highAvailability: true });

/** client1 → api1 → db1. */
const chain = (api: Node, db: Node) => ({ nodes: [client, api, db], edges: [link("client1", "api1"), link("api1", "db1")] });

/** client1 → lb1 (2 × S) → api1 → db1 (one replica, failover). */
const ha = (api: Node, dbSize: Node["size"]) => ({
  nodes: [client, part("lb1", "lb", "S", { instances: 2 }), api, part("db1", "sql", dbSize, { readReplicas: 1, failover: true })],
  edges: [link("client1", "lb1"), link("lb1", "api1"), link("api1", "db1")],
});

/** api1 → cache1 (reads) → db1, api1 → db1 (writes); hit rate 0.8. */
const cached = (front: Node[], frontEdges: Link[], api: Node, cache: Node, db: Node) => ({
  nodes: [client, ...front, api, cache, db],
  edges: [...frontEdges, link("api1", "cache1", { carries: "reads" }), link("cache1", "db1", { carries: "reads" }), link("api1", "db1", { carries: "writes" })],
});

/** api1 → db1, and half the writes go through queue1 to worker1. */
const queued = (front: Node[], frontEdges: Link[], api: Node, db: Node, queue: Node) => ({
  nodes: [client, ...front, api, db, queue, part("worker1", "worker", "M")],
  edges: [...frontEdges, link("api1", "db1"), link("api1", "queue1", { carries: "writes", ratio: 0.5 }), link("queue1", "worker1")],
});

/** Reads through cdn1 (hit rate 0.9), writes straight to the back end at `entry`. */
const throughCdn = (cdn: Node, entry: string, rest: Node[], restEdges: Link[]) => ({
  nodes: [client, cdn, ...rest],
  edges: [link("client1", "cdn1", { carries: "reads" }), link("client1", entry, { carries: "writes" }), link("cdn1", entry, { carries: "reads" }), ...restEdges],
});

const api = (size: Node["size"], instances?: number) => part("api1", "api", size, instances ? { instances } : {});
const db = (size: Node["size"]) => part("db1", "sql", size);
const cache = (more: Omit<Node, "id" | "type" | "size"> = {}) => part("cache1", "cache", "S", { hitRate: 0.8, ...more });
const lb = part("lb1", "lb", "S", { instances: 2 });
const toLb = [link("client1", "lb1"), link("lb1", "api1")];

export const DRAFTS: DraftCase[] = [
  // Plain: no high availability, no budget.
  { id: "blog", description: "A personal blog where people read posts and sometimes leave comments", wanted: plain(1000), reference: chain(api("S"), db("S")) },
  { id: "recipes", description: "A recipe website where people search recipes and save favourites", wanted: plain(3000), reference: chain(api("M"), db("S")) },
  { id: "school", description: "A school portal where students check timetables and submit homework", wanted: plain(6000), reference: chain(api("L"), db("M")) },
  { id: "news", description: "A local news site with articles and reader comments", wanted: plain(15000), reference: chain(api("L", 2), db("L")) },
  { id: "feed", description: "A photo-sharing app where people mostly scroll a feed of popular photos", wanted: plain(20000), reference: cached([], [link("client1", "api1")], api("L", 2), cache(), db("M")) },
  { id: "newsletter", description: "A newsletter signup site that sends a welcome email to every new subscriber", wanted: plain(6000), reference: queued([], [link("client1", "api1")], api("L"), db("M"), part("queue1", "queue", "S")) },
  { id: "leaderboard", description: "A game leaderboard that stores scores as simple key-value records", wanted: plain(10000), reference: { nodes: [client, api("L"), part("kv1", "nosql", "S")], edges: [link("client1", "api1"), link("api1", "kv1")] } },
  { id: "docs", description: "A documentation site with lots of static pages and a small feedback form", wanted: plain(30000), reference: throughCdn(part("cdn1", "cdn", "S", { hitRate: 0.9 }), "api1", [api("L"), db("M")], [link("api1", "db1")]) },
  { id: "shortener", description: "A URL shortener that turns long links into short ones and redirects visitors", wanted: plain(2000), reference: { nodes: [client, part("dns1", "dns", undefined), api("S"), db("S")], edges: [link("client1", "dns1"), link("dns1", "api1"), link("api1", "db1")] } },
  { id: "mobile", description: "The back end of a fitness app, with one entry point for the phone app", wanted: plain(10000), reference: { nodes: [client, part("gw1", "gateway", "S"), api("L"), db("M")], edges: [link("client1", "gw1"), link("gw1", "api1"), link("api1", "db1")] } },

  // The parts added in M52 to M56 (D40m). Default limits: ext1 100 a second, limiter1 1,000.
  { id: "jobs", description: "A job board where people mostly search thousands of job ads by keyword", wanted: plain(6000), reference: { nodes: [client, api("L"), part("search1", "search", "L"), db("S")], edges: [link("client1", "api1"), link("api1", "search1", { carries: "reads" }), link("api1", "db1", { carries: "writes" })] } },
  {
    id: "payments",
    description: "A shop that charges cards through an outside payment provider",
    wanted: plain(6000),
    reference: { nodes: [client, api("L"), db("M"), part("queue1", "queue", "S"), part("worker1", "worker", "M"), part("ext1", "external", undefined)], edges: [link("client1", "api1"), link("api1", "db1"), link("api1", "queue1", { carries: "writes", ratio: 0.5 }), link("queue1", "worker1"), link("worker1", "ext1")] },
  },
  {
    id: "subscribers",
    description: "An order service where the email, stock and analytics services must each get every order",
    wanted: plain(3000),
    reference: { nodes: [client, api("M"), db("S"), part("topic1", "topic", "S"), ...["email1", "stock1", "analytics1"].map((id) => part(id, "worker", "M"))], edges: [link("client1", "api1"), link("api1", "db1"), link("api1", "topic1", { carries: "writes" }), ...["email1", "stock1", "analytics1"].map((id) => link("topic1", id))] },
  },
  { id: "limited", description: "A public API with a rate limiter in front, so no rush of callers can swamp it", wanted: plain(6000), reference: { nodes: [client, part("limiter1", "limiter", undefined), api("L"), db("M")], edges: [link("client1", "limiter1"), link("limiter1", "api1"), link("api1", "db1")] } },
  { id: "sensors", description: "A sensor platform that stores more writes than one database can take, so its data has to be split", wanted: plain(120000), reference: cached([], [link("client1", "api1")], api("L", 12), cache(), part("db1", "sql", "L", { shards: 3 })) },

  // High availability: nothing may be a single point of failure.
  { id: "ha-tool", description: "An internal tool for a small company that must keep working if a server fails", wanted: available(1000), reference: ha(api("S", 2), "S") },
  { id: "ha-catalogue", description: "An online shop's product catalogue that must stay up if any one server fails", wanted: available(4000), reference: ha(api("S", 2), "S") },
  { id: "ha-booking", description: "A hotel booking site that can't go down when one machine fails", wanted: available(8000), reference: ha(api("M", 2), "M") },
  { id: "ha-tickets", description: "A concert ticket site that must survive the loss of any single server", wanted: available(16000), reference: ha(api("L", 2), "L") },
  { id: "ha-feed", description: "A social feed people mostly read, which must stay up through any single failure", wanted: available(20000), reference: cached([lb], toLb, api("L", 2), cache({ fallback: true }), part("db1", "sql", "M", { readReplicas: 1, failover: true })) },
  { id: "ha-chat", description: "A chat app that stores message history as key-value records and must survive a server failure", wanted: available(10000), reference: { nodes: [client, lb, api("M", 2), part("kv1", "nosql", "S", { instances: 2 })], edges: [...toLb, link("api1", "kv1")] } },
  { id: "ha-orders", description: "An order system that saves orders and sends confirmation emails, with no single point of failure", wanted: available(6000), reference: queued([lb], toLb, api("M", 2), part("db1", "sql", "M", { readReplicas: 1, failover: true }), part("queue1", "queue", "S", { instances: 2 })) },
  { id: "ha-files", description: "A file-sharing service that stores uploaded files and must keep working if a server fails", wanted: available(4000), reference: { nodes: [client, lb, api("S", 2), part("files1", "objectStorage", "S", { instances: 2 })], edges: [...toLb, link("api1", "files1")] } },
  { id: "ha-gateway", description: "A public API for partners behind one gateway, with no single point of failure", wanted: available(8000), reference: { nodes: [client, part("gw1", "gateway", "S", { instances: 2 }), api("M", 2), part("db1", "sql", "M", { readReplicas: 1, failover: true })], edges: [link("client1", "gw1"), link("gw1", "api1"), link("api1", "db1")] } },
  { id: "ha-media", description: "A video course site with mostly static content that must stay up through any single failure", wanted: available(30000), reference: throughCdn(part("cdn1", "cdn", "S", { hitRate: 0.9, fallback: true }), "lb1", [lb, api("M", 2), part("db1", "sql", "M", { readReplicas: 1, failover: true })], [link("lb1", "api1"), link("api1", "db1")]) },

  // A budget, some with high availability too.
  { id: "budget-blog", description: "A hobby blog on a tight budget", wanted: { ...plain(1000), budget: 150 }, reference: chain(api("S"), db("S")) },
  { id: "budget-forum", description: "A small discussion forum for a club", wanted: { ...plain(3000), budget: 250 }, reference: chain(api("M"), db("S")) },
  { id: "budget-photos", description: "A photo gallery people mostly browse, on a limited budget", wanted: { ...plain(20000), budget: 700 }, reference: cached([], [link("client1", "api1")], api("L", 2), cache(), db("M")) },
  { id: "budget-orders", description: "A small online store that emails a receipt for every order", wanted: { ...plain(6000), budget: 600 }, reference: queued([], [link("client1", "api1")], api("L"), db("M"), part("queue1", "queue", "S")) },
  { id: "budget-scores", description: "A quiz app that stores scores as key-value records, kept cheap", wanted: { ...plain(10000), budget: 300 }, reference: { nodes: [client, api("L"), part("kv1", "nosql", "S")], edges: [link("client1", "api1"), link("api1", "kv1")] } },
  { id: "budget-docs", description: "A help centre of static articles with a contact form, kept cheap", wanted: { ...plain(30000), budget: 500 }, reference: throughCdn(part("cdn1", "cdn", "S", { hitRate: 0.9 }), "api1", [api("L"), db("M")], [link("api1", "db1")]) },
  { id: "budget-ha-catalogue", description: "A shop catalogue that must survive a server failure, on a budget", wanted: { ...available(4000), budget: 350 }, reference: ha(api("S", 2), "S") },
  { id: "budget-ha-booking", description: "A booking site for a chain of gyms, with no single point of failure and a budget", wanted: { ...available(8000), budget: 700 }, reference: ha(api("M", 2), "M") },
  { id: "budget-ha-feed", description: "A community feed people mostly read, highly available but on a budget", wanted: { ...available(20000), budget: 1000 }, reference: cached([lb], toLb, api("L", 2), cache({ fallback: true }), part("db1", "sql", "M", { readReplicas: 1, failover: true })) },
  { id: "budget-ha-files", description: "A cheap file-sharing service that must keep working if a server fails", wanted: { ...available(4000), budget: 300 }, reference: { nodes: [client, lb, api("S", 2), part("files1", "objectStorage", "S", { instances: 2 })], edges: [...toLb, link("api1", "files1")] } },
];
