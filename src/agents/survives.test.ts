// D38(s): high availability in drafts means one failure loses nothing. Figures hand-calculated in D38(s).
import { describe, expect, it } from "vitest";
import type { Model } from "../engine/types";
import { checkDraft, type Wanted } from "./checks";
import { shrink } from "./shrink";

const client = { id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } };
const part = (id: string, type: string, instances: number, size: string) => ({ id, type, params: { instances, size } });
const cache = (instances: number) => ({ id: "cache1", type: "cache", params: { instances, size: "S", hitRate: 0.8 } });
const sql = (readReplicas = 0) => ({ id: "sql1", type: "sql", params: { size: "S", readReplicas, replicationCost: 1, failover: true } });
const edge = (source: string, target: string, carries = "both", ratio = 1) => ({ id: `${source}-${target}-${carries}`, source, target, ratio, carries });
const design = (nodes: object[], edges: object[]) => ({ settings: { totalUsers: 1, hopMs: 1, fastFailMs: 1 }, nodes: [client, ...nodes], edges }) as Model;
const ha = (users: number): Wanted => ({ users, highAvailability: true });
const noSpof = (m: Model, w: Wanted) => checkDraft(m, w).find((c) => c.name === "noSpof")!;

/** The gym booking draft that passed on 2026-12-23: lb1 feeds api1 and search1. */
const booking = (copies: number, replicas: number) =>
  design(
    [part("lb1", "lb", 2, "S"), part("api1", "api", 1, "M"), cache(copies), sql(replicas), part("search1", "search", 1, "M")],
    [edge("client1", "lb1"), edge("lb1", "api1", "both", 0.5), edge("lb1", "search1", "both", 0.5), edge("api1", "cache1", "reads", 0.8), edge("api1", "sql1", "writes"), edge("api1", "sql1", "reads", 0.2), edge("cache1", "sql1", "reads")],
  );
const MIXED = "lb1 sends to api1 and search1, which can't stand in for each other. A load balancer needs copies of one type: remove lb1's connection to search1 and let api1 call it.";

describe("high availability in drafts (D38s)", () => {
  it("budget-ha-booking: names the load balancer, and the half outages D10c doesn't count", () => {
    // sql1 gone: all of api1's half fails. cache1 gone: only its reads, 50% × 80% = 40%.
    expect(noSpof(booking(1, 0), ha(8000))).toMatchObject({
      state: "fail",
      detail: `${MIXED} If cache1 fails, 40% of requests are lost. If sql1's primary fails, 50% of requests are lost.`,
    });
  });

  it("with copies of cache1 and sql1, only the load balancer is left", () => {
    expect(noSpof(booking(2, 1), ha(8000)).detail).toBe(MIXED);
  });

  it("without high availability asked, neither is checked", () => {
    expect(noSpof(booking(1, 0), { users: 8000, highAvailability: false }).state).toBe("skipped");
  });

  it("two API servers of which one alone uses sql1: shrinking keeps sql1's replica", () => {
    // Half the traffic needs sql1, half needs nosql1: D10c names neither, so the replica used to go.
    const m = design(
      [part("lb1", "lb", 2, "S"), part("api1", "api", 1, "M"), part("api2", "api", 1, "M"), part("nosql1", "nosql", 2, "S"), sql(1)],
      [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "api2"), edge("api1", "sql1"), edge("api2", "nosql1")],
    );
    const s = shrink(m, ha(8000));
    expect(s.steps).toEqual([]);
    expect(noSpof(s.model, ha(8000)).state).toBe("pass");
  });

  it("a part already named as a single point of failure isn't named twice", () => {
    const m = design([part("api1", "api", 2, "M"), sql()], [edge("client1", "api1"), edge("api1", "sql1")]);
    expect(noSpof(m, ha(4000)).detail).toBe("sql1's primary is a single point of failure.");
  });

  it("one worker behind a queue is fine: users lose nothing", () => {
    const m = design(
      [part("api1", "api", 2, "M"), sql(1), part("queue1", "queue", 2, "S"), part("worker1", "worker", 1, "M")],
      [edge("client1", "api1"), edge("api1", "sql1"), edge("api1", "queue1", "writes"), edge("queue1", "worker1")],
    );
    expect(noSpof(m, ha(4000)).state).toBe("pass");
  });

  it("survivors too small for the load are not a failure of this check", () => {
    // 400 a second on two APIs at S (250 each): alone, one serves 62%, but nothing depends on the other.
    const m = design(
      [part("lb1", "lb", 2, "S"), part("api1", "api", 1, "S"), part("api2", "api", 1, "S"), sql(1)],
      [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "api2"), edge("api1", "sql1"), edge("api2", "sql1")],
    );
    expect(noSpof(m, ha(4000)).state).toBe("pass");
  });

  it("no advice to move a part that can't sit behind the API server", () => {
    const m = design(
      [part("lb1", "lb", 2, "S"), part("api1", "api", 1, "M"), part("gateway1", "gateway", 2, "S"), part("api2", "api", 2, "M"), sql(1)],
      [edge("client1", "lb1"), edge("lb1", "api1"), edge("lb1", "gateway1"), edge("gateway1", "api2"), edge("api1", "sql1"), edge("api2", "sql1")],
    );
    expect(noSpof(m, ha(4000)).detail).toBe("lb1 sends to api1 and gateway1, which can't stand in for each other. A load balancer needs copies of one type.");
  });
});
