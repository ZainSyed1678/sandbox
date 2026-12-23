// D28: the scenarios that ship. Documents are D23 saved documents, untrusted until parsed (like templates, D25a).
import asyncTemplate from "../templates/async.json";
import monolith from "../templates/monolith.json";
import type { Scenario } from "./scenarios";

const M = (instances: number) => ({ instances, size: "M" });
const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const edge = (source: string, target: string, carries = "both") => ({ id: `${source}->${target}`, source, target, ratio: 1, carries });
const settings = (totalUsers: number) => ({ totalUsers, hopMs: 1, fastFailMs: 1 });
const layout = (positions: Record<string, { x: number; y: number }>) => ({ positions, viewport: null, notes: [], readOnly: false });

const firstSteps: Scenario = {
  id: "first-steps",
  title: "First steps",
  kind: "guided",
  brief: "A client with 1,000 users and nowhere to send its requests. Build it up one step at a time.",
  start: { version: 1, model: { settings: settings(1000), nodes: [client], edges: [] }, layout: layout({ client1: { x: 0, y: 200 } }) },
  solution: {
    version: 1,
    model: {
      settings: settings(1000),
      nodes: [client, { id: "lb1", type: "lb", params: M(1) }, { id: "api1", type: "api", params: M(1) }, { id: "api2", type: "api", params: M(1) }],
      edges: [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "api2")],
    },
    layout: layout({ client1: { x: 0, y: 200 }, lb1: { x: 260, y: 200 }, api1: { x: 520, y: 80 }, api2: { x: 520, y: 320 } }),
  },
  steps: [
    {
      title: "Serve the requests",
      instruction: "Add an API server and connect client1 to it.",
      goals: [{ kind: "uses", type: "api" }, { kind: "success", users: 1000, atLeast: 99 }],
      hints: ["Press API server in the palette, then drag from client1's right terminal to the new card's left terminal."],
    },
    {
      title: "Survive a crash",
      instruction: "Servers fail. Keep at least 95% of requests working with api1 down.",
      goals: [{ kind: "success", users: 1000, atLeast: 95, kill: ["api1"] }],
      hints: [
        "A server can't take over from itself: add a second API server.",
        "Put a load balancer between client1 and the servers. It stops sending requests to a server that is down.",
      ],
    },
  ],
};

/** The monolith with api1 at two instances: 600 req/s on 1,000 of capacity. */
const monolithSolution = {
  ...monolith,
  model: { ...monolith.model, nodes: monolith.model.nodes.map((n) => (n.id === "api1" ? { ...n, params: { ...n.params, instances: 2 } } : n)) },
};

const scaleMonolith: Scenario = {
  id: "scale-monolith",
  title: "Scale the monolith",
  kind: "challenge",
  brief: "6,000 users, one API server and one database. Make it keep up without spending more than $800 a month.",
  start: monolith,
  solution: monolithSolution,
  steps: [
    {
      title: "Keep up",
      instruction: "At least 99% of requests succeed at 6,000 users, for at most $800 a month.",
      goals: [{ kind: "success", users: 6000, atLeast: 99 }, { kind: "cost", atMost: 800 }],
      hints: ["Select api1: it gets 600 req/s but can handle 500.", "Give api1 a second instance in its panel: 2 × 500 = 1,000 req/s."],
    },
  ],
};

const sql = (size: string, readReplicas: number) => ({ size, readReplicas, replicationCost: 1 });

/** D28e: reads swamp a database with no cache; then the traffic doubles. */
const tooManyReaders: Scenario = {
  id: "too-many-readers",
  title: "Too many readers",
  kind: "guided",
  brief: "20,000 users, mostly reading. Every read goes to the database, and half the requests fail.",
  start: {
    version: 1,
    model: {
      settings: settings(20000),
      nodes: [client, { id: "api1", type: "api", params: M(5) }, { id: "db1", type: "sql", params: sql("M", 0) }],
      edges: [edge("client1", "api1"), edge("api1", "db1")],
    },
    layout: layout({ client1: { x: 0, y: 200 }, api1: { x: 260, y: 200 }, db1: { x: 780, y: 200 } }),
  },
  solution: {
    version: 1,
    model: {
      settings: settings(40000),
      nodes: [
        client,
        { id: "api1", type: "api", params: M(10) },
        { id: "cache1", type: "cache", params: { ...M(1), hitRate: 0.8 } },
        { id: "db1", type: "sql", params: sql("L", 0) },
      ],
      edges: [edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("api1", "db1", "writes"), edge("cache1", "db1", "reads")],
    },
    layout: layout({ client1: { x: 0, y: 200 }, api1: { x: 260, y: 200 }, cache1: { x: 520, y: 60 }, db1: { x: 780, y: 200 } }),
  },
  steps: [
    {
      title: "Cache the reads",
      instruction: "Put a cache in front of the database so at least 99% of requests succeed at 20,000 users.",
      goals: [{ kind: "uses", type: "cache" }, { kind: "success", users: 20000, atLeast: 99 }],
      hints: [
        "Select db1: it gets 2,000 req/s and handles 1,000. 1,600 of them are reads.",
        "Add a cache. Connect api1 → cache1 carrying reads, cache1 → db1 carrying reads (the misses), and set api1 → db1 to carry writes only.",
      ],
    },
    {
      title: "Twice the readers",
      instruction: "The audience doubles. Keep at least 99% of requests succeeding at 40,000 users.",
      goals: [{ kind: "success", users: 40000, atLeast: 99 }],
      hints: [
        "At 40,000 users api1 gets 4,000 req/s: give it enough instances (500 each).",
        "db1 still gets 640 misses and 800 writes, 1,440 req/s. A large database handles 2,000.",
      ],
    },
  ],
};

/** D28e: an over-built design; keep it surviving a crash for much less. */
const cutTheBill: Scenario = {
  id: "cut-the-bill",
  title: "Cut the bill",
  kind: "challenge",
  brief: "3,000 users on a design built for far more. It costs $1,840 a month. Keep it surviving a crash for at most $500.",
  start: {
    version: 1,
    model: {
      settings: settings(3000),
      nodes: [
        client,
        { id: "lb1", type: "lb", params: M(1) },
        ...["api1", "api2", "api3"].map((id) => ({ id, type: "api", params: { instances: 1, size: "L" } })),
        { id: "db1", type: "sql", params: sql("L", 2) },
      ],
      edges: [edge("client1", "lb1"), ...["api1", "api2", "api3"].flatMap((id) => [edge("lb1", id), edge(id, "db1")])],
    },
    layout: layout({ client1: { x: 0, y: 200 }, lb1: { x: 260, y: 200 }, api1: { x: 520, y: 40 }, api2: { x: 520, y: 200 }, api3: { x: 520, y: 360 }, db1: { x: 780, y: 200 } }),
  },
  solution: {
    version: 1,
    model: {
      settings: settings(3000),
      nodes: [client, { id: "lb1", type: "lb", params: M(1) }, { id: "api1", type: "api", params: M(1) }, { id: "api2", type: "api", params: M(1) }, { id: "db1", type: "sql", params: sql("M", 0) }],
      edges: [edge("client1", "lb1"), ...["api1", "api2"].flatMap((id) => [edge("lb1", id), edge(id, "db1")])],
    },
    layout: layout({ client1: { x: 0, y: 200 }, lb1: { x: 260, y: 200 }, api1: { x: 520, y: 80 }, api2: { x: 520, y: 320 }, db1: { x: 780, y: 200 } }),
  },
  steps: [
    {
      title: "Spend less",
      instruction: "At least 99% of requests succeed at 3,000 users with api1 down, for at most $500 a month.",
      goals: [{ kind: "success", users: 3000, atLeast: 99, kill: ["api1"] }, { kind: "cost", atMost: 500 }],
      hints: [
        "Monthly cost, at the bottom of the right-hand column, lists what each part costs. 300 req/s is small: look at what each part can handle.",
        "Two medium API servers survive one crash (300 ÷ 500), and one medium database with no replicas handles 300 of its 1,000.",
      ],
    },
  ],
};

/** D28e: the Async template at 9,000 users; the worker falls behind. */
const backlog: Scenario = {
  id: "backlog",
  title: "The backlog that never drains",
  kind: "challenge",
  brief: "Every user's request succeeds, but the worker can't keep up: unprocessed jobs pile up forever. Fix it for at most $700 a month.",
  start: { ...asyncTemplate, model: { ...asyncTemplate.model, settings: settings(9000) } },
  solution: {
    ...asyncTemplate,
    model: {
      ...asyncTemplate.model,
      settings: settings(9000),
      nodes: asyncTemplate.model.nodes.map((n) => (n.id === "worker1" ? { ...n, params: { ...n.params, instances: 2 } } : n)),
    },
  },
  steps: [
    {
      title: "Drain the queue",
      instruction: "No backlog at 9,000 users, at least 99% of requests succeeding, for at most $700 a month.",
      goals: [{ kind: "noBacklog", users: 9000 }, { kind: "success", users: 9000, atLeast: 99 }, { kind: "cost", atMost: 700 }],
      hints: ["Select worker1: 180 messages arrive each second and it handles 100.", "Give worker1 a second instance: 2 × 100 = 200 msg/s, for $100 more."],
    },
  ],
};

/** D40m: one request in ten is an order, so 40 orders a second on a normal day and 200 in the sale. */
const shopper = { ...client, params: { ...client.params, readRatio: 0.9 } };
const provider = { id: "pay1", type: "external", params: { limit: 100, latencyMs: 200, monthlyUsd: 0 } };
const services = ["email1", "stock1", "analytics1"];
const serviceNodes = services.map((id) => ({ id, type: "worker", params: { instances: 1, size: "S" } }));
const salePositions = { client1: { x: 0, y: 200 }, api1: { x: 260, y: 200 }, db1: { x: 840, y: 0 }, email1: { x: 840, y: 200 }, stock1: { x: 840, y: 400 }, analytics1: { x: 840, y: 600 } };

/** Wider than the other scenarios, so it opens zoomed out. */
const saleLayout = (more: Record<string, { x: number; y: number }>) => ({ ...layout({ ...salePositions, ...more }), viewport: { x: 24, y: 24, zoom: 0.65 } });

const flashSale: Scenario = {
  id: "flash-sale",
  title: "Flash sale",
  kind: "challenge",
  brief: "A shop with 4,000 users on a normal day gets 20,000 for a short sale. Its payment provider takes 100 calls a second and won't raise that. Payments and emails may finish after the sale, but none may be refused, and email, stock and analytics each need every order.",
  start: {
    version: 1,
    model: {
      settings: settings(20000),
      nodes: [shopper, { id: "api1", type: "api", params: M(2) }, { id: "db1", type: "sql", params: sql("M", 0) }, provider, { id: "queue1", type: "queue", params: M(1) }, ...serviceNodes],
      edges: [edge("client1", "api1"), edge("api1", "db1"), edge("api1", "pay1", "writes"), edge("api1", "queue1", "writes"), ...services.map((id) => edge("queue1", id))],
    },
    layout: saleLayout({ pay1: { x: 570, y: 520 }, queue1: { x: 570, y: 320 } }),
  },
  solution: {
    version: 1,
    model: {
      settings: settings(20000),
      nodes: [
        shopper,
        { id: "api1", type: "api", params: M(5) },
        { id: "cache1", type: "cache", params: { ...M(1), hitRate: 0.8 } },
        { id: "db1", type: "sql", params: sql("M", 0) },
        { id: "topic1", type: "topic", params: M(1) },
        { id: "worker1", type: "worker", params: M(1) },
        provider,
        ...serviceNodes,
      ],
      edges: [
        edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "db1", "reads"), edge("api1", "db1", "writes"),
        edge("api1", "topic1", "writes"), ...services.map((id) => edge("topic1", id)), edge("topic1", "worker1"), edge("worker1", "pay1"),
      ],
    },
    layout: saleLayout({ cache1: { x: 560, y: 0 }, topic1: { x: 570, y: 360 }, worker1: { x: 840, y: 800 }, pay1: { x: 1100, y: 800 } }),
  },
  steps: [
    {
      title: "Survive the sale",
      instruction: "At 20,000 users at least 99% of requests succeed and pay1 refuses nothing. On a normal day every service gets every order and keeps up. At most $1,100 a month.",
      goals: [
        { kind: "success", users: 20000, atLeast: 99 },
        { kind: "noRefused", users: 20000 },
        { kind: "delivered", users: 4000, to: ["pay1", ...services] },
        { kind: "noBacklog", users: 4000 },
        { kind: "cost", atMost: 1100 },
      ],
      hints: [
        "In the sale api1 gets 2,000 req/s and handles 1,000. db1 handles 1,000 too, and 1,800 of the 2,000 are reads: a cache is cheaper than a bigger database.",
        "The sale brings 200 orders a second and pay1 takes 100. If api1 doesn't wait for pay1, a worker can call it at a steady pace and finish after the sale. A medium worker does 100 a second.",
        "queue1 gives each order to only one of email1, stock1 and analytics1. A pub/sub topic gives every subscriber its own copy.",
        "One way: api1 with 5 instances; cache1 for reads; topic1 instead of queue1, feeding email1, stock1, analytics1 and a new medium worker1; worker1 calls pay1, and api1 no longer does.",
      ],
    },
  ],
};

export const SCENARIOS: Scenario[] = [firstSteps, scaleMonolith, tooManyReaders, cutTheBill, backlog, flashSale];
