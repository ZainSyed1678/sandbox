/**
 * Throwaway: precomputes real engine results for the UI mockup (ui-v1.html).
 * Run: npx rolldown mockups/generate.ts -o <tmp>/gen.mjs -p node && node <tmp>/gen.mjs > mockups/ui-v1.data.js
 */
import { analyze } from "../src/engine/analyze";

const e = (source: string, target: string) => ({ id: `${source}->${target}`, source, target, ratio: 1 });

function model(design: "drawn" | "scaled", users: number, kill: string) {
  const apiInstances = design === "drawn" ? 1 : 3;
  const api = (id: string) => ({ id, type: "api", params: { instances: apiInstances, size: "M" }, ...(kill === id ? { killed: true } : {}) });
  return {
    settings: { totalUsers: users, hopMs: 1, fastFailMs: 1 },
    nodes: [
      { id: "client", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } },
      { id: "lb", type: "lb", params: { instances: 1, size: "M" }, ...(kill === "lb" ? { killed: true } : {}) },
      api("api1"),
      api("api2"),
      api("api3"),
      { id: "db", type: "sql", params: { size: "L", readReplicas: design === "drawn" ? 0 : 3 }, ...(kill === "db" ? { primaryKilled: true } : {}) },
    ],
    edges: [e("client", "lb"), e("lb", "api1"), e("lb", "api2"), e("lb", "api3"), e("api1", "db"), e("api2", "db"), e("api3", "db")],
  };
}

const states: Record<string, unknown> = {};
for (const design of ["drawn", "scaled"] as const)
  for (const users of [10_000, 30_000, 60_000])
    for (const kill of ["none", "api1", "lb", "db"])
      states[`${design}|${users}|${kill}`] = { model: model(design, users, kill), result: analyze(model(design, users, kill)) };

console.log(`window.MOCK_STATES = ${JSON.stringify(states)};`);
