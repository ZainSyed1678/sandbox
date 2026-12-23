// D29g: every shipped lesson's stops, with the numbers hand-calculated before running.
import { describe, expect, it } from "vitest";
import { APPS } from "./apps";
import { LESSONS } from "./index";
import { padAt, situation } from "./lessons";

const read = (id: string) => {
  const lesson = LESSONS.find((l) => l.id === id);
  if (!lesson) throw new Error(`no lesson ${id}`);
  return lesson.stops.map((_, i) => {
    const pad = padAt(lesson, i);
    if (!pad.ok) throw new Error(pad.problem);
    return [situation(pad.doc.model), pad.text];
  });
};
/** The limits stop: last, fixed prose, at the document's own users. */
const limits = (id: string) => {
  const lesson = LESSONS.find((l) => l.id === id)!;
  const last = lesson.stops.at(-1)!;
  return { title: last.title, placeholders: /\{/.test(last.text), users: last.users, kill: last.kill, primaryDown: last.primaryDown };
};

describe("D29g shipped lessons", () => {
  it("lessons in order: the templates, three classics, then the v2 features (D30d) and the new parts (D40i)", () => {
    expect(LESSONS.map((l) => l.id)).toEqual(["monolith", "three-tier", "read-heavy", "async", "url-shortener", "news-feed", "image-hosting", "retries", "failover", "search", "outside-services", "pub-sub", "rate-limiter", "sharding", ...APPS.map((l) => l.id)]);
  });
  it("each ends with what the model leaves out, in fixed prose", () => {
    for (const l of LESSONS) expect(limits(l.id), l.id).toEqual({ title: "What the model leaves out", placeholders: false, users: undefined, kill: undefined, primaryDown: undefined });
  });
  it("Classic 3-tier", () => {
    expect(read("three-tier").slice(0, 3)).toEqual([
      ["9,000 users", "At 9,000 users, lb1 shares 900 req/s across three servers: api1 gets 300 (60%). 100% succeed."],
      ["12,000 users", "At 12,000 users db1 is at 120%: its one replica serves every read and also replays every write. The servers are only at 80%, yet just 86% succeed."],
      ["9,000 users, api1 down", "With api1 down, lb1 stops sending it requests and shares its 900 req/s between the other two: api2 now gets 450 (90%). 100% still succeed."],
    ]);
  });
  it("Read-heavy", () => {
    expect(read("read-heavy").slice(0, 3)).toEqual([
      ["12,000 users", "Pages go through the servers, files through the CDN. cache1 gets 960 reads a second and passes only the misses on, so db1 sees 432 (43%). cdn1 sends just 96 misses a second to storage1. 100% succeed for $965 a month."],
      ["20,000 users", "At 20,000 users each server gets 667 req/s (133%) and drops the excess before the cache can help. cache1 and cdn1 have room to spare; 75% succeed."],
      ["12,000 users, cache1 down", "With cache1 down, every page read fails: its fallback is off, so reads don't go on to the database (the Failover lesson turns it on). Only writes get through: 20% succeed."],
    ]);
  });
  it("Async processing", () => {
    expect(read("async").slice(0, 3)).toEqual([
      ["4,000 users", "At 4,000 users api1 answers reads from db1 and puts each write on queue1: 80 messages a second. worker1 takes them off at its own pace (80%). 100% succeed."],
      ["6,000 users", "At 6,000 users 120 messages a second arrive and worker1 runs at 120%. Users still see 100%, because queue1 accepted their writes, but the backlog grows every second."],
      ["4,000 users, worker1 down", "With worker1 down, users still see 100%: queue1 takes their writes. Nothing processes them: 80 messages a second pile up, and db1 only sees the reads (320)."],
    ]);
  });
  it("URL shortener", () => {
    expect(read("url-shortener").slice(0, 2)).toEqual([
      ["20,000 users", "Opening a short link is a read; making one is a write. At 20,000 users api1 gets 2,000 req/s (66%) and asks cache1 first, so nosql1 sees only misses and new links: 380 req/s (4%). 100% succeed for $1,040 a month."],
      ["80,000 users", "At 80,000 users api1 gets 8,000 req/s and runs at 266%: 37% succeed. nosql1 is barely busy (7%). The wall is the servers, which are the cheapest part to add."],
    ]);
  });
  it("News feed", () => {
    expect(read("news-feed").slice(0, 3)).toEqual([
      ["10,000 users", "At 10,000 users api1 serves 800 feed reads a second from cache1; only the misses reach nosql1. 100% succeed for $1,800 a month."],
      ["10,000 users", "Each post goes on queue1 (200 a second) and worker1 copies it into ten followers' feeds: its connection to nosql1 multiplies by 10. So nosql1 takes 2,160 requests a second (27%), most of them feed writes."],
      ["40,000 users", "At 40,000 users 800 posts a second reach worker1 (266%): feeds fall behind, yet posting still succeeds (100%). Fan-out on write makes reading cheap and writing expensive."],
    ]);
  });
  it("Image hosting", () => {
    expect(read("image-hosting").slice(0, 2)).toEqual([
      ["20,000 users", "At 20,000 users 1,800 image views a second go to cdn1 (1%), and only its misses reach storage1. Uploads take the other path: api1 gets 200 a second (20%). 100% succeed for $780 a month."],
      ["800,000 users", "At 800,000 users cdn1 takes 72,000 views a second (72%) and storage1 is at 20%: views scale. Uploads don't: api1 gets 8,000 a second (800%) and drops most of them. 91% succeed, because uploads are a small share of requests."],
    ]);
  });
  it("Failover (D31f)", () => {
    expect(read("failover").slice(0, 4)).toEqual([
      ["6,000 users", "At 6,000 users cache1 answers most of the 480 reads a second, so db1 sees just 216 (21%). Both have failover on. 100% succeed."],
      ["6,000 users, cache1 down", "With cache1 down, its reads go straight to db1 instead of failing: db1 now takes 600 req/s (60%) and 100% still succeed. cache1 is no longer a single point of failure."],
      ["12,000 users, cache1 down", "At 12,000 users with cache1 down, db1 must take every read: 1,200 req/s, and its replica runs at 120%. Only 86% succeed. A fallback only works if the origin has room for the whole load."],
      ["6,000 users, db1's primary down", "With db1's primary down, its one replica is promoted and serves reads and writes alone: 216 req/s (21%). Writes carry on and 100% succeed. Without failover, every write would fail."],
    ]);
  });
  // client1 has 70% of users (80% reads), client2 30% (all searches); one write in five updates the index.
  // 10,000 users: 700 + 300 a second; index 300 + 700 × 0.2 × 0.2 = 328 ÷ 400 = 82%; db1 700 ÷ 2,000 = 35%.
  // $300 + $200 + $400 + $60 + $100 + $160 = $1,220.
  // 20,000: index 600 + 56 = 656 ⇒ 164%, so 400 ÷ 656 of the 600 searches succeed: (1,400 + 365.9) ÷ 2,000 = 88.3%; db1 70%.
  it("Search (D40c)", () => {
    expect(read("search").slice(0, 3)).toEqual([
      ["10,000 users", "Pages and orders go through api1 to db1: 700 a second (35%). Searches go through api2 to search1, which also gets the changes queue1 and worker1 pass on: 328 a second (82%). 100% succeed for $1,220 a month."],
      ["20,000 users", "At 20,000 users search1 gets 656 a second (164%), so some searches fail and 88% of all requests succeed. Pages and orders are untouched: db1 is only at 70%. If db1 answered the searches too, this rush would compete with every order."],
      ["10,000 users, search1 down", "With search1 down, every search fails, but nothing else does: 70% succeed. The shop still sells, because api1 never waits for search1: changes to the index go through queue1."],
    ]);
  });
  // Two shops, 300 requests a second each at 6,000 users: api 30%, db 30%.
  // Shop 1: reads 1 + 7.14 + 1 + 14.29 = 23.43; writes + 201 ⇒ 63.6 ms on average. Shop 2: writes + 1 + 5.03 ⇒ 24.6 ms.
  it("Outside services (D40d)", () => {
    expect(read("outside-services").slice(0, 3)).toEqual([
      ["6,000 users", "Two shops take the same orders. In shop 1, api1 waits for the payment provider ext1; in shop 2, api2 puts the payment on queue1 and answers. Shop 1 takes 64 ms on average, shop 2 takes 25 ms."],
      ["12,000 users", "At 12,000 users ext1 gets 120 calls a second (120%) and refuses the rest, so 96% of shop 1's requests succeed. In shop 2 worker1 sets the pace: ext2 gets 100 a second (100%) and 100% succeed. The payments worker1 can't do yet (120%) wait in the queue."],
      ["6,000 users, ext1 and ext2 down", "With both providers down, every order in shop 1 fails: 80% of its requests succeed, all of them reads. Shop 2 still accepts every order (100%), but none of them is paid."],
    ]);
  });
  it("Pub/sub (D40e)", () => {
    expect(read("pub-sub").slice(0, 3)).toEqual([
      ["4,000 users", "Each order is published once on topic1 (80 a second), and every subscriber gets its own copy: email1 80, stock1 80. analytics1 only wants one in five: 16. 100% succeed for $760 a month."],
      ["4,000 users, stock1 down", "With stock1 down, its 80 orders a second pile up. email1 carries on at 80%, analytics1 at 16%, and customers see 100%. A queue would have handed stock1's work to the others, which can't do it."],
      ["6,000 users", "At 6,000 users 120 orders a second are published. email1 and stock1 each fall behind (120%), while analytics1 is at 24%. Orders still succeed (100%): nobody waits for a subscriber."],
    ]);
  });
  // The Monolith twice. 400 a second each: 1 + 25 + 1 + 10 ÷ 0.6 = 43.67 ms; with the limiter 2 ms more.
  it("Rate limiter (D40f)", () => {
    expect(read("rate-limiter").slice(0, 3)).toEqual([
      ["8,000 users", "Two copies of the same app, 400 requests a second each. The second has limiter1 in front, which lets 450 a second through. Nobody notices it yet: 100% succeed in 46 ms, against 100% in 44 ms without it."],
      ["12,000 users", "At 12,000 users each app gets 600 a second. api1 is at 120%, so its line never ends: 83% succeed and the wait is unbounded. api2 is held at 90%: 75% succeed in 55 ms on average, and 25% are told at once to try again later. Fewer people served, but nobody left waiting."],
      ["12,000 users, limiter1 down", "Every request to the second app goes through limiter1, so with it down 0% succeed there. The first app carries on at 83%."],
    ]);
  });
  it("Sharding (D40g)", () => {
    expect(read("sharding").slice(0, 2)).toEqual([
      ["24,000 users", "Two identical apps store sensor readings, so every request is a write. db1 is one large database, the biggest there is: 1,200 writes a second (60%). db2 is two of them, each with half the data (30%)."],
      ["48,000 users", "At 48,000 users db1 gets 2,400 writes a second (120%) and 83% succeed. A replica wouldn't help, because it copies every write. db2 splits the same writes over its shards (60%) and 100% succeed."],
    ]);
  });
  it("Retries (D30c/d)", () => {
    expect(read("retries").slice(0, 2)).toEqual([
      ["4,000 users, api1 down", "With api1 down, dns1 still sends it half the tries: DNS has no health checks. Each failed try is tried again, up to twice, so 87% succeed. The cost: api2 gets 350 tries a second and runs at 70%."],
      ["12,000 users", "At 12,000 users both servers are overloaded. Retries resend what was dropped, so each server gets 1,112 tries a second (222%), yet only 83% succeed: the servers can't do more work, retried or not."],
    ]);
  });
});
