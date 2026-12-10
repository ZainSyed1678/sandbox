// D29: the lessons that ship. Documents are D23 saved documents, untrusted until parsed (like templates, D25a).
// Text never holds a number the engine computes: those are placeholders (D29b). Numbers in D29e and D29g.
import asyncTemplate from "../templates/async.json";
import monolith from "../templates/monolith.json";
import readHeavy from "../templates/read-heavy.json";
import threeTier from "../templates/three-tier.json";
import type { Lesson } from "./lessons";

const LIMITS = "What the model leaves out";
const M = (instances: number) => ({ instances, size: "M" });
const client = (readRatio: number) => ({ id: "client1", type: "client", params: { userShare: 1, requestsPerUserPerMin: 6, readRatio } });
const edge = (source: string, target: string, carries = "both", ratio = 1) => ({ id: `${source}->${target}`, source, target, ratio, carries });
const doc = (totalUsers: number, nodes: unknown[], edges: unknown[], positions: Record<string, { x: number; y: number }>) => ({
  version: 1,
  model: { settings: { totalUsers, hopMs: 1, fastFailMs: 1 }, nodes, edges },
  layout: { positions, viewport: null, notes: [], readOnly: false },
});

const monolithLesson: Lesson = {
  id: "monolith",
  title: "Monolith",
  summary: "One server and one database: where every design starts, and the first wall it hits.",
  document: monolith,
  stops: [
    {
      title: "One server does everything",
      text: "At {users} users the client sends {offered:api1} requests a second. api1 runs at {load:api1} and db1 at {load:db1}: {success} succeed, for {cost} a month.",
      highlight: ["api1", "db1"],
      users: 4000,
    },
    {
      title: "The first wall",
      text: "At {users} users, {offered:api1} req/s reach api1, more than it can handle: it runs at {load:api1} and drops the rest. db1 only sees {offered:db1} ({load:db1}). {success} succeed.",
      highlight: ["api1"],
      users: 6000,
    },
    {
      title: "Nothing to fall back on",
      text: "With api1 down, the {offered:api1} req/s that arrive have nowhere else to go: {success} succeed and db1 gets {offered:db1}. A single server is a single point of failure.",
      highlight: ["api1"],
      users: 4000,
      kill: ["api1"],
    },
    {
      title: LIMITS,
      text: "Latency here is a queueing estimate, not a measurement, and this client doesn't retry: a dropped request is simply lost. Real clients retry, which adds load just when a server is already full (see the Retries lesson).",
      highlight: ["api1"],
    },
  ],
};

const threeTierLesson: Lesson = {
  id: "three-tier",
  title: "Classic 3-tier",
  summary: "A load balancer, three servers and a replicated database: scaling out, and a surprising wall.",
  document: threeTier,
  stops: [
    {
      title: "Spread the requests",
      text: "At {users} users, lb1 shares {offered:lb1} req/s across three servers: api1 gets {offered:api1} ({load:api1}). {success} succeed.",
      highlight: ["lb1", "api1", "api2", "api3"],
      users: 9000,
    },
    {
      title: "The replica is the wall",
      text: "At {users} users db1 is at {load:db1}: its one replica serves every read and also replays every write. The servers are only at {load:api1}, yet just {success} succeed.",
      highlight: ["db1"],
      users: 12000,
    },
    {
      title: "A server fails",
      text: "With api1 down, lb1 stops sending it requests and shares its {offered:lb1} req/s between the other two: api2 now gets {offered:api2} ({load:api2}). {success} still succeed.",
      highlight: ["api1", "lb1"],
      users: 9000,
      kill: ["api1"],
    },
    {
      title: LIMITS,
      text: "Replicas here never lag, so reads are never stale. Failover is off in this design, so a failed primary isn't replaced by a replica: writes simply stop (the Failover lesson turns it on). Real failover also pauses and can lose writes.",
      highlight: ["db1"],
    },
  ],
};

const readHeavyLesson: Lesson = {
  id: "read-heavy",
  title: "Read-heavy",
  summary: "A cache for pages and a CDN for files take the reads off the database.",
  document: readHeavy,
  stops: [
    {
      title: "Two paths for reads",
      text: "Pages go through the servers, files through the CDN. cache1 gets {offered:cache1} reads a second and passes only the misses on, so db1 sees {offered:db1} ({load:db1}). cdn1 sends just {offered:storage1} misses a second to storage1. {success} succeed for {cost} a month.",
      highlight: ["cache1", "cdn1"],
      users: 12000,
    },
    {
      title: "The servers are the wall",
      text: "At {users} users each server gets {offered:api1} req/s ({load:api1}) and drops the excess before the cache can help. cache1 and cdn1 have room to spare; {success} succeed.",
      highlight: ["api1", "api2", "api3"],
      users: 20000,
    },
    {
      title: "When the cache fails",
      text: "With cache1 down, every page read fails: its fallback is off, so reads don't go on to the database (the Failover lesson turns it on). Only writes get through: {success} succeed.",
      highlight: ["cache1"],
      users: 12000,
      kill: ["cache1"],
    },
    {
      title: LIMITS,
      text: "Cache entries never expire here (no TTL) and the hit rate is fixed, not earned by what users ask for. The CDN is one place with one hit rate: no edge locations close to users.",
      highlight: ["cache1", "cdn1"],
    },
  ],
};

const asyncLesson: Lesson = {
  id: "async",
  title: "Async processing",
  summary: "Writes go on a queue and a worker processes them later: users stop waiting, work can fall behind.",
  document: asyncTemplate,
  stops: [
    {
      title: "Hand the slow work to a queue",
      text: "At {users} users api1 answers reads from db1 and puts each write on queue1: {offered:queue1} messages a second. worker1 takes them off at its own pace ({load:worker1}). {success} succeed.",
      highlight: ["queue1", "worker1"],
      users: 4000,
    },
    {
      title: "A backlog that never drains",
      text: "At {users} users {offered:worker1} messages a second arrive and worker1 runs at {load:worker1}. Users still see {success}, because queue1 accepted their writes, but the backlog grows every second.",
      highlight: ["worker1"],
      users: 6000,
    },
    {
      title: "No worker at all",
      text: "With worker1 down, users still see {success}: queue1 takes their writes. Nothing processes them: {offered:worker1} messages a second pile up, and db1 only sees the reads ({offered:db1}).",
      highlight: ["worker1"],
      users: 4000,
      kill: ["worker1"],
    },
    {
      title: LIMITS,
      text: "The model is a steady state, not a timeline: it shows how fast a backlog grows, not how long it is or how long a job waits. Retries and dead-letter queues aren't modelled either.",
      highlight: ["queue1"],
    },
  ],
};

/** D29g: cache-aside in front of a key-value store; 90% of requests are redirects. */
const urlShortener: Lesson = {
  id: "url-shortener",
  title: "URL shortener",
  summary: "Short links: almost every request is a lookup, so a cache and a key-value store carry it.",
  document: doc(
    20000,
    [client(0.9), { id: "lb1", type: "lb", params: M(1) }, { id: "api1", type: "api", params: M(6) }, { id: "cache1", type: "cache", params: { ...M(1), hitRate: 0.9 } }, { id: "nosql1", type: "nosql", params: M(2) }],
    [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "nosql1", "reads"), edge("api1", "nosql1", "writes")],
    { client1: { x: 0, y: 200 }, lb1: { x: 240, y: 200 }, api1: { x: 480, y: 200 }, cache1: { x: 720, y: 60 }, nosql1: { x: 960, y: 200 } },
  ),
  stops: [
    {
      title: "Almost every request is a redirect",
      text: "Opening a short link is a read; making one is a write. At {users} users api1 gets {offered:api1} req/s ({load:api1}) and asks cache1 first, so nosql1 sees only misses and new links: {offered:nosql1} req/s ({load:nosql1}). {success} succeed for {cost} a month.",
      highlight: ["cache1", "nosql1"],
    },
    {
      title: "A traffic spike",
      text: "At {users} users api1 gets {offered:api1} req/s and runs at {load:api1}: {success} succeed. nosql1 is barely busy ({load:nosql1}). The wall is the servers, which are the cheapest part to add.",
      highlight: ["api1"],
      users: 80000,
    },
    {
      title: LIMITS,
      text: "Every short link is equally popular here: nosql1 spreads keys evenly across its instances. A link that goes viral would put all its reads on one shard, and the model can't show that hot key.",
      highlight: ["nosql1"],
    },
  ],
};

/** D29g: fan-out on write. The worker's connection to the feed store has ratio 10: each post lands in ten feeds. */
const newsFeed: Lesson = {
  id: "news-feed",
  title: "News feed",
  summary: "Fan-out on write: each post is copied into every follower's feed, so reading a feed is one lookup.",
  document: doc(
    10000,
    [
      client(0.8),
      { id: "lb1", type: "lb", params: M(1) },
      { id: "api1", type: "api", params: M(10) },
      { id: "cache1", type: "cache", params: { ...M(1), hitRate: 0.8 } },
      { id: "queue1", type: "queue", params: M(1) },
      { id: "worker1", type: "worker", params: M(3) },
      { id: "nosql1", type: "nosql", params: M(2) },
    ],
    [
      edge("client1", "lb1"),
      edge("lb1", "api1"),
      edge("api1", "cache1", "reads"),
      edge("cache1", "nosql1", "reads"),
      edge("api1", "queue1", "writes"),
      edge("queue1", "worker1"),
      edge("worker1", "nosql1", "both", 10),
    ],
    { client1: { x: 0, y: 200 }, lb1: { x: 240, y: 200 }, api1: { x: 480, y: 200 }, cache1: { x: 720, y: 40 }, queue1: { x: 720, y: 360 }, worker1: { x: 960, y: 360 }, nosql1: { x: 1200, y: 200 } },
  ),
  stops: [
    {
      title: "Reading a feed",
      text: "At {users} users api1 serves {offered:cache1} feed reads a second from cache1; only the misses reach nosql1. {success} succeed for {cost} a month.",
      highlight: ["cache1", "nosql1"],
    },
    {
      title: "One post, many feeds",
      text: "Each post goes on queue1 ({offered:queue1} a second) and worker1 copies it into ten followers' feeds: its connection to nosql1 multiplies by 10. So nosql1 takes {offered:nosql1} requests a second ({load:nosql1}), most of them feed writes.",
      highlight: ["queue1", "worker1", "nosql1"],
    },
    {
      title: "Four times the users",
      text: "At {users} users {offered:worker1} posts a second reach worker1 ({load:worker1}): feeds fall behind, yet posting still succeeds ({success}). Fan-out on write makes reading cheap and writing expensive.",
      highlight: ["worker1"],
      users: 40000,
    },
    {
      title: LIMITS,
      text: "Every user here has the same number of followers. Real feeds mix fan-out on write with fan-out on read for accounts with millions of followers; the model has one ratio per connection.",
      highlight: ["worker1"],
    },
  ],
};

/** D29g: views straight to a CDN in front of object storage; uploads through the servers. */
const imageHosting: Lesson = {
  id: "image-hosting",
  title: "Image hosting",
  summary: "Views go to a CDN in front of object storage; uploads go through the servers. The two scale apart.",
  document: doc(
    20000,
    [
      client(0.9),
      { id: "cdn1", type: "cdn", params: { ...M(1), hitRate: 0.9 } },
      { id: "storage1", type: "objectStorage", params: M(1) },
      { id: "lb1", type: "lb", params: M(1) },
      { id: "api1", type: "api", params: M(2) },
      { id: "db1", type: "sql", params: { size: "L", readReplicas: 0, replicationCost: 1 } },
    ],
    [edge("client1", "cdn1", "reads"), edge("cdn1", "storage1"), edge("client1", "lb1", "writes"), edge("lb1", "api1"), edge("api1", "storage1"), edge("api1", "db1")],
    { client1: { x: 0, y: 200 }, cdn1: { x: 260, y: 40 }, storage1: { x: 780, y: 40 }, lb1: { x: 260, y: 360 }, api1: { x: 520, y: 360 }, db1: { x: 780, y: 360 } },
  ),
  stops: [
    {
      title: "Views go to the CDN",
      text: "At {users} users {offered:cdn1} image views a second go to cdn1 ({load:cdn1}), and only its misses reach storage1. Uploads take the other path: api1 gets {offered:api1} a second ({load:api1}). {success} succeed for {cost} a month.",
      highlight: ["cdn1"],
    },
    {
      title: "Going viral",
      text: "At {users} users cdn1 takes {offered:cdn1} views a second ({load:cdn1}) and storage1 is at {load:storage1}: views scale. Uploads don't: api1 gets {offered:api1} a second ({load:api1}) and drops most of them. {success} succeed, because uploads are a small share of requests.",
      highlight: ["cdn1", "api1"],
      users: 800000,
    },
    {
      title: LIMITS,
      text: "One CDN with one hit rate: no edge locations or regions, and object storage has no per-object limits. Real CDN and storage bills are mostly bandwidth, which this model doesn't price.",
      highlight: ["cdn1", "storage1"],
    },
  ],
};

// D30d: client1 retries twice; DNS splits evenly with no health checks (D18b).
const retries: Lesson = {
  id: "retries",
  title: "Retries",
  summary: "Trying again rescues a partial failure, but can't add capacity to a full server.",
  document: doc(
    4000,
    [
      { ...client(0.8), params: { ...client(0.8).params, retries: 2 } },
      { id: "dns1", type: "dns", params: {} },
      { id: "api1", type: "api", params: M(1) },
      { id: "api2", type: "api", params: M(1) },
    ],
    [edge("client1", "dns1"), edge("dns1", "api1"), edge("dns1", "api2")],
    { client1: { x: 0, y: 100 }, dns1: { x: 260, y: 100 }, api1: { x: 520, y: 0 }, api2: { x: 520, y: 200 } },
  ),
  stops: [
    {
      title: "Retries rescue a partial failure",
      text: "With api1 down, dns1 still sends it half the tries: DNS has no health checks. Each failed try is tried again, up to twice, so {success} succeed. The cost: api2 gets {offered:api2} tries a second and runs at {load:api2}.",
      highlight: ["client1", "api2"],
      users: 4000,
      kill: ["api1"],
    },
    {
      title: "Retries don't add capacity",
      text: "At {users} users both servers are overloaded. Retries resend what was dropped, so each server gets {offered:api1} tries a second ({load:api1}), yet only {success} succeed: the servers can't do more work, retried or not.",
      highlight: ["api1", "api2"],
      users: 12000,
    },
    {
      title: LIMITS,
      text: "Every retry goes out at once: no backoff, no jitter and no retry budget, which real clients use to stop a retry storm. Servers never retry their own calls, and a failed try is assumed as likely to fail again as the first.",
      highlight: ["client1"],
    },
  ],
};

// D31f: cache1 falls back to db1 when it's down; db1 promotes its one replica when the primary fails.
const failover: Lesson = {
  id: "failover",
  title: "Failover",
  summary: "Let a dead part hand its work on, and it stops being a single point of failure. Something else pays for it.",
  document: doc(
    6000,
    [
      client(0.8),
      { id: "api1", type: "api", params: M(4) },
      { id: "cache1", type: "cache", params: { ...M(1), hitRate: 0.8, fallback: true } },
      { id: "db1", type: "sql", params: { size: "M", readReplicas: 1, replicationCost: 1, failover: true } },
    ],
    [edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "db1", "reads"), edge("api1", "db1", "writes")],
    { client1: { x: 0, y: 100 }, api1: { x: 260, y: 100 }, cache1: { x: 520, y: 0 }, db1: { x: 780, y: 100 } },
  ),
  stops: [
    {
      title: "Two parts that could fail",
      text: "At {users} users cache1 answers most of the {offered:cache1} reads a second, so db1 sees just {offered:db1} ({load:db1}). Both have failover on. {success} succeed.",
      highlight: ["cache1", "db1"],
      users: 6000,
    },
    {
      title: "The cache falls back",
      text: "With cache1 down, its reads go straight to db1 instead of failing: db1 now takes {offered:db1} req/s ({load:db1}) and {success} still succeed. cache1 is no longer a single point of failure.",
      highlight: ["cache1", "db1"],
      users: 6000,
      kill: ["cache1"],
    },
    {
      title: "What the fallback costs",
      text: "At {users} users with cache1 down, db1 must take every read: {offered:db1} req/s, and its replica runs at {load:db1}. Only {success} succeed. A fallback only works if the origin has room for the whole load.",
      highlight: ["db1"],
      users: 12000,
      kill: ["cache1"],
    },
    {
      title: "A replica takes over",
      text: "With db1's primary down, its one replica is promoted and serves reads and writes alone: {offered:db1} req/s ({load:db1}). Writes carry on and {success} succeed. Without failover, every write would fail.",
      highlight: ["db1"],
      users: 6000,
      primaryDown: ["db1"],
    },
    {
      title: LIMITS,
      text: "Promotion here is instant and loses no writes; real failover takes seconds and can drop the last writes. A cache that comes back starts empty, and a cache that dies sends a stampede to the origin at once: neither is modelled.",
      highlight: ["cache1", "db1"],
    },
  ],
};

export const LESSONS: Lesson[] = [monolithLesson, threeTierLesson, readHeavyLesson, asyncLesson, urlShortener, newsFeed, imageHosting, retries, failover];
