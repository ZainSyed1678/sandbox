// Seeded generator for the benchmark. Randomness lives here, never in the engine.

/** mulberry32: tiny seeded PRNG, same graph on every run. */
function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A layered (so acyclic, so valid) architecture: 200 nodes, 400 edges. Most nodes have 1 instance ⇒ SPOF candidates. */
export function generate(seed = 42) {
  const random = prng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(random() * xs.length)]!;
  const sizes = ["S", "M", "L"] as const;
  const nodes: object[] = [];
  const layer = (prefix: string, count: number, make: (id: string) => object) =>
    Array.from({ length: count }, (_, i) => {
      const id = `${prefix}${String(i).padStart(3, "0")}`;
      nodes.push(make(id));
      return id;
    });
  const sized = (type: string) => (id: string) => ({ id, type, params: { instances: random() < 0.8 ? 1 : 2, size: pick([...sizes]) } });

  const clients = layer("c", 5, (id) => ({ id, type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio: 0.8 } }));
  const lbs = layer("lb", 15, sized("lb"));
  const apis = layer("api", 80, sized("api"));
  const caches = layer("cache", 20, (id) => ({ id, type: "cache", params: { instances: 1, size: "M", hitRate: 0.9 } }));
  const queues = layer("q", 10, sized("queue"));
  const workers = layer("w", 30, sized("worker"));
  const sqls = layer("sql", 20, (id) => ({ id, type: "sql", params: { size: pick([...sizes]), readReplicas: Math.floor(random() * 3) } }));
  const nosqls = layer("kv", 20, sized("nosql"));
  const stores = [...sqls, ...nosqls];

  const edges: object[] = [];
  const connect = (sources: string[], perSource: number, targets: string[]) => {
    for (const source of sources) {
      for (let i = 0; i < perSource; i++) edges.push({ id: `e${edges.length}`, source, target: pick(targets), ratio: 1 });
    }
  };
  connect(clients, 2, lbs); //            10
  connect(lbs, 4, apis); //               60
  connect(apis, 3, [...caches, ...queues, ...stores]); // 240
  connect(caches, 2, stores); //          40
  connect(queues, 3, workers); //         30
  connect(workers.slice(0, 20), 1, stores); // 20  ⇒ 400
  return { settings: { totalUsers: 50_000, hopMs: 1, fastFailMs: 1 }, nodes, edges };
}
