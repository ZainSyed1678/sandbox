import { describe, expect, it } from "vitest";
import { forwardPass } from "./forward";
import { topoOrder } from "./order";
import { ratiosFor, rolesFor, type RoleSpec } from "./test-helpers";
import { successPass } from "./success";
import type { Carries, Edge, Flow } from "./types";

const e = (source: string, target: string, ratio = 1, carries: Carries = "both"): Edge => ({
  id: `${source}->${target}`,
  source,
  target,
  ratio,
  carries,
});

function run(
  capacity: Record<string, number>,
  edges: Edge[],
  demand: Record<string, Flow>,
  spec: RoleSpec = {},
) {
  const ids = Object.keys(capacity);
  const { order } = topoOrder(ids, edges);
  const fwd = forwardPass(order, capacity, edges, ratiosFor(ids, edges, spec), demand);
  return successPass(order, fwd, edges, rolesFor(ids, spec));
}

/** Client (100 rps, 80/20) → API → DB, with the given capacities and API → DB ratio. */
function skeleton(apiCap: number, dbCap: number, ratio = 1) {
  return run({ client: Infinity, api: apiCap, db: dbCap }, [e("client", "api"), e("api", "db", ratio)], { client: { reads: 80, writes: 20 } });
}

describe("D2 successPass", () => {
  it("healthy chain ⇒ everything succeeds", () => {
    const s = skeleton(1000, 1000);
    expect(s.client).toEqual({ reads: 1, writes: 1 });
    expect(s.db).toEqual({ reads: 1, writes: 1 });
  });

  it("leaf: s = 1 − d (DB drops 20%)", () => {
    expect(skeleton(1000, 80).db!.reads).toBeCloseTo(0.8);
  });

  it("chain: API (d = 0) → DB (d = 0.2) ⇒ s_API = 0.8, and the client sees 0.8", () => {
    const s = skeleton(1000, 80);
    expect(s.api!.reads).toBeCloseTo(0.8);
    expect(s.client!.reads).toBeCloseTo(0.8);
  });

  it("fan-out: ratio 3, s_DB = 0.9 ⇒ s_API = 0.9³ = 0.729", () => {
    // DB offered 300, capacity 270 ⇒ d = 0.1
    expect(skeleton(1000, 270, 3).api!.reads).toBeCloseTo(0.729);
  });

  it("drops compound: API d = 0.5, DB d = 0.2 ⇒ client 0.4", () => {
    // API accepts 50 of 100; DB gets 50, capacity 40 ⇒ d = 0.2
    expect(skeleton(50, 40).client!.reads).toBeCloseTo(0.4);
  });

  it("down DB (capacity 0) ⇒ client success 0", () => {
    expect(skeleton(1000, 0).client).toEqual({ reads: 0, writes: 0 });
  });

  it("ratio 0 to a down node ⇒ no calls, no failure (s⁰ = 1)", () => {
    expect(skeleton(1000, 0, 0).api).toEqual({ reads: 1, writes: 1 });
  });

  it("reads and writes are both computed", () => {
    const s = skeleton(1000, 80);
    expect(s.api!.writes).toBeCloseTo(0.8);
  });
});

describe("D2 successPass: load balancer and carries", () => {
  it("LB: shares ½ / ½, children s = 1.0 / 0.6 ⇒ weighted average 0.8", () => {
    // 100 reads split 50 / 50; b has capacity 30 ⇒ d = 0.4 ⇒ s_b = 0.6
    const s = run(
      { client: Infinity, lb: 1e9, a: 1e9, b: 30 },
      [e("client", "lb"), e("lb", "a"), e("lb", "b")],
      { client: { reads: 100, writes: 0 } },
      { lb: ["lb"] },
    );
    expect(s.b!.reads).toBeCloseTo(0.6);
    expect(s.lb!.reads).toBeCloseTo(0.8);
  });

  it("LB with no targets fails everything it accepts (D13)", () => {
    const s = run({ client: Infinity, lb: 1e9 }, [e("client", "lb")], { client: { reads: 80, writes: 20 } }, { lb: ["lb"] });
    expect(s.lb).toEqual({ reads: 0, writes: 0 });
    expect(s.client).toEqual({ reads: 0, writes: 0 });
  });

  it("separate classes: a failing reads-only path doesn't change write success", () => {
    // db (reads only) drops half its traffic
    const s = run(
      { client: Infinity, api: 1e9, db: 40 },
      [e("client", "api"), e("api", "db", 1, "reads")],
      { client: { reads: 80, writes: 20 } },
    );
    expect(s.api!.reads).toBeCloseTo(0.5);
    expect(s.api!.writes).toBe(1);
  });
});

describe("D2/D14 successPass: cache", () => {
  it("hit 0.9, miss path s = 0.5 ⇒ reads 0.9 + 0.1 × 0.5 = 0.95; writes go through ⇒ 0.5", () => {
    // DB receives 8 misses + 20 writes = 28, capacity 14 ⇒ d = 0.5
    const s = run(
      { client: Infinity, cache: 1e9, db: 14 },
      [e("client", "cache"), e("cache", "db")],
      { client: { reads: 80, writes: 20 } },
      { cache: { cache: 0.9 } },
    );
    expect(s.db!.reads).toBeCloseTo(0.5);
    expect(s.cache!.reads).toBeCloseTo(0.95);
    expect(s.cache!.writes).toBeCloseTo(0.5);
  });

  it("D14: cache with no origin ⇒ hits succeed, misses fail; writes end there (s = 1)", () => {
    const s = run({ client: Infinity, cache: 1e9 }, [e("client", "cache")], { client: { reads: 80, writes: 20 } }, { cache: { cache: 0.9 } });
    expect(s.cache!.reads).toBeCloseTo(0.9);
    expect(s.cache!.writes).toBe(1);
  });

  it("D14: a writes-only edge out is not a read route ⇒ misses still fail", () => {
    const s = run(
      { client: Infinity, cache: 1e9, db: 1e9 },
      [e("client", "cache"), e("cache", "db", 1, "writes")],
      { client: { reads: 80, writes: 20 } },
      { cache: { cache: 0.9 } },
    );
    expect(s.cache!.reads).toBeCloseTo(0.9);
    expect(s.cache!.writes).toBe(1);
  });
});

describe("D2/D15 queue: publish is sync, consume is async", () => {
  const q = { queue: ["queue"] };
  const writes = (n: number) => ({ client: { reads: 0, writes: n } });

  it("publish rejected (queue d = 0.1) ⇒ upstream success 0.9, whatever the worker does", () => {
    const s = run({ client: Infinity, queue: 90, worker: 1 }, [e("client", "queue"), e("queue", "worker")], writes(100), q);
    expect(s.queue!.writes).toBeCloseTo(0.9);
    expect(s.client!.writes).toBeCloseTo(0.9);
  });

  it("async isolation: worker drops 50% behind a healthy queue ⇒ upstream success 1", () => {
    const s = run({ client: Infinity, queue: 1e9, worker: 50 }, [e("client", "queue"), e("queue", "worker")], writes(100), q);
    expect(s.worker!.writes).toBeCloseTo(0.5); // the worker's own result still shows the drop
    expect(s.queue!.writes).toBe(1);
    expect(s.client!.writes).toBe(1);
  });

  it("D15: queue with no consumers ⇒ publisher success 1", () => {
    const s = run({ client: Infinity, queue: 1e9 }, [e("client", "queue")], writes(100), q);
    expect(s.client!.writes).toBe(1);
  });

  it("fan-out API → DB + API → Queue (0.2): only the DB and the publish count", () => {
    const s = run(
      { client: Infinity, api: 1e9, db: 1e9, queue: 1e9, worker: 1 },
      [e("client", "api"), e("api", "db"), e("api", "queue", 0.2), e("queue", "worker")],
      writes(100),
      q,
    );
    expect(s.api!.writes).toBe(1);
  });
});

describe("D17b DNS splits like an LB", () => {
  it("DNS → a (healthy) + b (drops half) ⇒ ½ × 1 + ½ × 0.5 = 0.75", () => {
    const s = run(
      { client: Infinity, dns: Infinity, a: 1e9, b: 12.5 }, // each target gets 25 rps; b keeps 12.5 ⇒ d 0.5
      [e("client", "dns"), e("dns", "a"), e("dns", "b")],
      { client: { reads: 40, writes: 10 } },
      { dns: ["dns"] },
    );
    expect(s.dns!.reads).toBeCloseTo(0.75);
    expect(s.client!.writes).toBeCloseTo(0.75);
  });

  it("DNS with no targets fails everything (D17b, like D13)", () => {
    const s = run({ client: Infinity, dns: Infinity }, [e("client", "dns")], { client: { reads: 40, writes: 10 } }, { dns: ["dns"] });
    expect(s.client).toEqual({ reads: 0, writes: 0 });
  });
});
