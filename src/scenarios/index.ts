// D28: the scenarios that ship. Documents are D23 saved documents, untrusted until parsed (like templates, D25a).
import monolith from "../templates/monolith.json";
import type { Scenario } from "./scenarios";

const M = (instances: number) => ({ instances, size: "M" });
const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const edge = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1, carries: "both" });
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

export const SCENARIOS: Scenario[] = [firstSteps, scaleMonolith];
