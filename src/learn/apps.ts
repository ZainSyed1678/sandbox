// D41: how ten popular apps work, each built around one idea. Small teaching models based on what each company has
// published (`source`): every size, count, hit rate and price is ours. Numbers in D41d.
import { doc, edge, L, LIMITS, M } from "./build";
import type { Lesson } from "./lessons";

const node = (id: string, type: string, params: object) => ({ id, type, params });
const client = (id: string, readRatio: number, requestsPerUserPerMin = 6, userShare = 1) => node(id, "client", { userShare, requestsPerUserPerMin, readRatio });
const sql = (id: string, more: object = {}) => node(id, "sql", { size: "M", readReplicas: 0, replicationCost: 1, ...more });
/** Column and row on the pad. */
const at = (col: number, row: number) => ({ x: col * 260, y: row * 200 });

const youtube: Lesson = {
  id: "youtube",
  title: "YouTube",
  summary: "Watching is easy to share out. The hard work happens once, after each upload.",
  source: { label: "YouTube on processing uploads (2021)", url: "https://blog.youtube/inside-youtube/new-era-video-infrastructure/" },
  document: doc(
    40000,
    [
      client("client1", 0.999), node("cdn1", "cdn", { ...M(1), hitRate: 0.95 }), node("storage1", "objectStorage", M(1)),
      node("api1", "api", L(6)), node("cache1", "cache", { ...M(1), hitRate: 0.9 }), sql("db1"),
      node("queue1", "queue", M(1)), node("worker1", "worker", { ...L(4), assumptions: { workMs: 2000 } }),
    ],
    [
      edge("client1", "cdn1", "reads"), edge("cdn1", "storage1"), edge("client1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "db1", "reads"),
      edge("api1", "db1", "writes"), edge("api1", "storage1", "writes"), edge("api1", "queue1", "writes"), edge("queue1", "worker1"), edge("worker1", "storage1", "both", 4),
    ],
    { client1: at(0, 1), cdn1: at(1, 0), api1: at(1, 2), cache1: at(2.4, 2), db1: at(3.7, 2), queue1: at(2.4, 3.1), worker1: at(3.7, 3.1), storage1: at(4.8, 0) },
  ),
  stops: [
    {
      title: "Watching",
      text: "Almost everyone is watching. cdn1 answers {offered:cdn1} video requests a second from its copies, so storage1, which holds every video, handles only {offered:storage1} a second. {success} succeed for {cost} a month.",
      highlight: ["cdn1", "storage1"],
    },
    {
      title: "One upload, four videos",
      text: "About one request in a thousand is an upload: {offered:queue1} a second. Each one is quick to accept, but then has to be made again in four sizes, for phones, laptops and TVs. That takes 2 seconds of computing each, so worker1's four large machines are at {load:worker1}.",
      highlight: ["queue1", "worker1", "storage1"],
    },
    {
      title: "Processing stops",
      text: "With worker1 down, new videos wait in queue1, {offered:queue1} more every second. Watching isn't touched, and uploading still works: {success} succeed. A video that says \"processing\" is a queue doing its job.",
      highlight: ["queue1", "worker1"],
      kill: ["worker1"],
    },
    {
      title: LIMITS,
      text: "Real videos take minutes of computing, not 2 seconds, and YouTube designed its own chips for the job. A video is also sent in many small pieces from a place near the viewer, and the bill is mostly bandwidth, which this model doesn't price. Search, comments and recommendations are systems of their own.",
      highlight: ["worker1", "cdn1"],
    },
  ],
};

const whatsapp: Lesson = {
  id: "whatsapp",
  title: "WhatsApp",
  summary: "The server passes messages on and then forgets them. One message can mean several deliveries.",
  source: { label: "Meta on WhatsApp and several devices (2021)", url: "https://engineering.fb.com/2021/07/14/security/whatsapp-multi-device/" },
  document: doc(
    20000,
    [
      client("client1", 0.5, 12), node("gateway1", "gateway", M(2)), node("api1", "api", L(9)), node("nosql1", "nosql", L(3)),
      node("queue1", "queue", M(2)), node("worker1", "worker", { ...L(4), assumptions: { workMs: 2 } }), node("push1", "external", { limit: 1000, latencyMs: 200, monthlyUsd: 0 }),
    ],
    [edge("client1", "gateway1"), edge("gateway1", "api1"), edge("api1", "nosql1"), edge("api1", "queue1", "writes", 3), edge("queue1", "worker1"), edge("worker1", "nosql1"), edge("worker1", "push1", "both", 0.1)],
    { client1: at(0, 1), gateway1: at(1, 1), api1: at(2, 1), nosql1: at(4, 0), queue1: at(3, 2), worker1: at(4, 2), push1: at(5, 2) },
  ),
  stops: [
    {
      title: "Deliver, then forget",
      text: "Each message goes to about three devices, so queue1 gets {offered:queue1} deliveries a second. nosql1 is a waiting room, not an archive: messages stay only until they're delivered. {success} succeed for {cost} a month.",
      highlight: ["queue1", "worker1", "nosql1"],
    },
    {
      title: "Happy New Year",
      text: "At midnight on New Year's Eve, {users} users write at once. gateway1 ({load:gateway1}) and api1 ({load:api1}) still take every message: {success} succeed. worker1 is at {load:worker1}, so messages arrive late, but none are lost.",
      highlight: ["api1", "worker1"],
      users: 40000,
    },
    {
      title: "Phones that are asleep",
      text: "push1 is the phone maker's own service that wakes a sleeping phone. With it down {success} still succeed: messages wait in nosql1 until the app is opened.",
      highlight: ["push1", "nosql1"],
      kill: ["push1"],
    },
    {
      title: LIMITS,
      text: "Phones really keep one connection open all day, and holding millions of those is the hard part; the model only counts requests. Messages are also locked on your phone so the server can't read them, and your phone makes one locked copy for each device. An undelivered message is deleted after 30 days.",
      highlight: ["gateway1"],
    },
  ],
};

const uber: Lesson = {
  id: "uber",
  title: "Uber",
  summary: "Thousands of moving cars, and a map cut into cells to find the nearest one.",
  source: { label: "Uber on dividing the map into cells (2018)", url: "https://www.uber.com/blog/h3/" },
  document: doc(
    20000,
    [client("client1", 0, 15, 0.2), client("client2", 0.9, 3, 0.8), node("api1", "api", L(4)), node("api2", "api", L(3)), node("nosql1", "nosql", L(2)), sql("db1")],
    [edge("client1", "api1"), edge("api1", "nosql1"), edge("client2", "api2"), edge("api2", "nosql1", "reads", 7), edge("api2", "db1", "writes")],
    { client1: at(0, 0), api1: at(1, 0), nosql1: at(2.3, 0), client2: at(0, 1.4), api2: at(1, 1.4), db1: at(2.3, 1.4) },
  ),
  stops: [
    {
      title: "Two kinds of data",
      text: "Drivers' phones report where they are {offered:api1} times a second, and riders make {offered:api2} requests a second. nosql1 keeps only the latest position of each car, filed under a cell of the map. Finished trips are different: they must never be lost, so they go to db1, just {offered:db1} a second. {cost} a month.",
      highlight: ["nosql1", "db1"],
    },
    {
      title: "Seven cells for one search",
      text: "The nearest car may be just across a cell's edge, so each search looks in the rider's cell and the six around it. Seven lookups per search is why nosql1 handles {offered:nosql1} a second ({load:nosql1}), far more than anyone asked for.",
      highlight: ["api2", "nosql1"],
    },
    {
      title: "Friday night",
      text: "At {users} users nosql1 is at {load:nosql1} and drops about one lookup in eight. Drivers hardly notice: {served:client1} succeed, and a fresh position follows soon. A rider's search needs all seven answers, so only {served:client2} of riders' requests succeed.",
      highlight: ["nosql1", "client2"],
      users: 60000,
    },
    {
      title: "The map goes blank",
      text: "With nosql1 down nobody can find a car: {served:client2} of riders' requests succeed, all of them trips being saved. db1 still gets its {offered:db1} a second, so no trip is lost, and nosql1 fills up again as drivers report in.",
      highlight: ["nosql1", "db1"],
      kill: ["nosql1"],
    },
    {
      title: LIMITS,
      text: "Every cell is equally busy here; a real airport or stadium is not. Choosing a car also takes road distance, traffic and price into account, and payments and maps are further systems. How often a phone reports, and searching seven cells, are our choices.",
      highlight: ["nosql1"],
    },
  ],
};

const googleDocs: Lesson = {
  id: "google-docs",
  title: "Google Docs",
  summary: "Several people type in one document at once, because it is saved as a list of changes.",
  source: { label: "Google on editing together (2010)", url: "https://drive.googleblog.com/2010/09/whats-different-about-new-google-docs_22.html" },
  document: doc(
    4000,
    [client("client1", 0.1, 30), node("lb1", "lb", M(1)), node("api1", "api", L(4)), node("nosql1", "nosql", M(1)), node("queue1", "queue", M(1)), node("worker1", "worker", M(2)), node("storage1", "objectStorage", M(1))],
    [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "nosql1"), edge("api1", "storage1", "reads"), edge("api1", "queue1", "writes", 0.05), edge("queue1", "worker1"), edge("worker1", "storage1")],
    { client1: at(0, 1), lb1: at(1, 1), api1: at(2, 1), nosql1: at(3, 0), queue1: at(3, 2), worker1: at(4, 2), storage1: at(5, 1) },
  ),
  stops: [
    {
      title: "Save the changes",
      text: "Typing sends small changes, not the whole document. api1 puts them in order, adjusts the ones that clash, and adds each to the end of a list in nosql1: {offered:nosql1} requests a second ({load:nosql1}), nine in ten of them edits. {success} succeed for {cost} a month.",
      highlight: ["api1", "nosql1"],
    },
    {
      title: "Now and then, a full copy",
      text: "A document is its list of changes, and replaying a long list is slow. So once in every twenty edits worker1 saves a finished copy to storage1: {offered:worker1} a second. Opening a document then takes the latest copy plus the few changes since.",
      highlight: ["queue1", "worker1", "storage1"],
    },
    {
      title: "The copies are gone",
      text: "With storage1 down nobody can open a document, but people already typing carry on, because edits only need nosql1: {success} succeed. The copies can be made again from the list; the list is what matters.",
      highlight: ["storage1", "nosql1"],
      kill: ["storage1"],
    },
    {
      title: LIMITS,
      text: "Everyone in one document has to reach the same place, so its changes get one order. lb1 can't do that here: it shares requests out evenly. Your own typing shows at once, before the server answers, which the model can't show either. The finished copies are our addition; Google's posts describe the list.",
      highlight: ["lb1", "api1"],
    },
  ],
};

const dropbox: Lesson = {
  id: "dropbox",
  title: "Dropbox",
  summary: "The bytes of your files in one place, and the list of what they are in another.",
  source: { label: "Dropbox on its own storage system (2016)", url: "https://dropbox.tech/infrastructure/inside-the-magic-pocket" },
  document: doc(
    10000,
    [client("client1", 0.5), node("api1", "api", L(2)), sql("db1", { shards: 2 }), node("api2", "api", L(6)), node("storage1", "objectStorage", M(1)), node("queue1", "queue", M(1)), node("worker1", "worker", L(4))],
    [edge("client1", "api1"), edge("api1", "db1"), edge("api1", "queue1", "writes"), edge("queue1", "worker1"), edge("client1", "api2", "both", 4), edge("api2", "storage1")],
    { client1: at(0, 1), api1: at(1, 0), db1: at(2, 0), queue1: at(2, 1), worker1: at(3, 1), api2: at(1, 2), storage1: at(2, 2) },
  ),
  stops: [
    {
      title: "Blocks and lists",
      text: "A file is cut into blocks. The blocks go through api2 to storage1 ({offered:storage1} a second); db1 only keeps the list of which blocks make up which file ({offered:db1} a second). Heavy bytes and small facts need different machines. {success} succeed for {cost} a month.",
      highlight: ["storage1", "db1"],
    },
    {
      title: "Your other devices",
      text: "Each saved file goes on queue1 ({offered:queue1} a second), and worker1 ({load:worker1}) tells your other devices there is something new. They fetch only the blocks that changed, not the whole file.",
      highlight: ["queue1", "worker1"],
    },
    {
      title: "Bytes without a list",
      text: "With db1 down, storage1 still moves {offered:storage1} blocks a second, yet {success} of requests succeed. Without the list, nobody knows which blocks belong to which file. That is why db1 is split in two and needs the most care.",
      highlight: ["db1", "storage1"],
      kill: ["db1"],
    },
    {
      title: LIMITS,
      text: "Every file here is four blocks; Dropbox's are up to 4 MB each, so a big file has thousands. A block it already has doesn't need sending again, which saves a lot of traffic, and every block is kept in at least two places. The model has none of that, and it doesn't price bandwidth.",
      highlight: ["api2", "storage1"],
    },
  ],
};

const amazon: Lesson = {
  id: "amazon",
  title: "Amazon",
  summary: "One page put together by many services, and one order that sets several of them to work.",
  source: { label: "Amazon on the store behind its basket (2007)", url: "https://www.allthingsdistributed.com/2007/10/amazons_dynamo.html" },
  document: doc(
    20000,
    [
      client("client1", 0.9), node("lb1", "lb", M(1)), node("api1", "api", M(8)), node("cache1", "cache", { ...M(1), hitRate: 0.95 }), node("nosql1", "nosql", M(1)),
      node("search1", "search", M(2)), node("cart1", "nosql", M(1)), sql("db1"), node("topic1", "topic", M(1)),
      node("stock1", "worker", M(3)), node("ship1", "worker", M(3)), node("email1", "worker", M(3)),
    ],
    [
      edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "nosql1", "reads"), edge("api1", "search1", "reads", 0.3), edge("api1", "cart1", "both", 0.5),
      edge("api1", "db1", "writes"), edge("api1", "topic1", "writes"), edge("topic1", "stock1"), edge("topic1", "ship1"), edge("topic1", "email1"),
    ],
    { client1: at(0, 2), lb1: at(1, 2), api1: at(2, 2), cache1: at(3.2, 0), nosql1: at(4.4, 0), search1: at(3.2, 1), cart1: at(3.2, 2), db1: at(3.2, 3), topic1: at(3.2, 4), stock1: at(4.4, 3), ship1: at(4.4, 4), email1: at(4.4, 5) },
  ),
  stops: [
    {
      title: "One page, many services",
      text: "api1 builds each page by asking other services: products from cache1, results from search1 ({load:search1}), your basket from cart1 ({load:cart1}). Each has its own data and can grow alone. {success} succeed for {cost} a month.",
      highlight: ["api1", "cache1", "search1", "cart1"],
    },
    {
      title: "One order, three jobs",
      text: "An order is saved in db1 and announced once on topic1: {offered:topic1} a second. stock1, ship1 and email1 each get a copy and work at their own pace ({load:stock1}). The shopper doesn't wait for any of them.",
      highlight: ["topic1", "stock1", "ship1", "email1"],
    },
    {
      title: "Emails stop",
      text: "With email1 down, confirmations pile up, {offered:email1} a second, while stock and shipping carry on. {success} succeed. Adding a fourth job later means adding a subscriber, not changing the checkout.",
      highlight: ["email1"],
      kill: ["email1"],
    },
    {
      title: "Search stops",
      text: "With search1 down {success} succeed: here every page waits for every service, so one failure breaks them all. The more services a page needs, the more it must be able to leave one out.",
      highlight: ["search1", "api1"],
      kill: ["search1"],
    },
    {
      title: LIMITS,
      text: "A real page can leave out a part that doesn't answer; the model can't, so it shows the worst case. In 2007 Amazon wrote that a page could call over 150 services. It also wanted adding to a basket to work even during failures, and accepted that two versions of a basket might need merging afterwards.",
      highlight: ["cart1", "search1"],
    },
  ],
};

const ticketmaster: Lesson = {
  id: "ticketmaster",
  title: "Ticketmaster",
  summary: "Far more people than tickets, so a waiting room lets them in at a pace the shop can take.",
  source: { label: "Ticketmaster on how its queue works (2025)", url: "https://discover.ticketmaster.com/how-ticketmaster-queue-works/" },
  document: doc(
    2000,
    [
      client("client1", 0.8), node("limiter1", "limiter", { limit: 400, latencyMs: 1, monthlyUsd: 20 }), node("api1", "api", M(2)), sql("db1"),
      node("pay1", "external", { limit: 100, latencyMs: 200, monthlyUsd: 0 }), node("queue1", "queue", M(1)), node("worker1", "worker", M(1)),
    ],
    [edge("client1", "limiter1"), edge("limiter1", "api1"), edge("api1", "db1"), edge("api1", "pay1", "writes"), edge("api1", "queue1", "writes"), edge("queue1", "worker1")],
    { client1: at(0, 1), limiter1: at(1, 1), api1: at(2, 1), db1: at(3.2, 0), pay1: at(3.2, 1), queue1: at(3.2, 2), worker1: at(4.3, 2) },
  ),
  stops: [
    {
      title: "A quiet Tuesday",
      text: "On a quiet day {offered:limiter1} requests a second arrive and limiter1 lets them all in. One in five is a purchase, so pay1, the payment provider, gets {offered:pay1} a second ({load:pay1}). {success} succeed for {cost} a month.",
      highlight: ["limiter1", "pay1"],
    },
    {
      title: "Tickets go on sale",
      text: "A big tour goes on sale and {offered:limiter1} requests a second arrive. limiter1 lets in {served:client1} and tells the other {throttled:client1} to wait. Behind it everything is calm: pay1 is at {load:pay1} and db1 at {load:db1}. The limit was chosen so that pay1 can keep up.",
      highlight: ["limiter1", "pay1"],
      users: 40000,
    },
    {
      title: "The door jams",
      text: "Everyone comes in through limiter1, so with it down {success} succeed, although every part behind it is healthy. The door has to be the most reliable part of all.",
      highlight: ["limiter1"],
      users: 40000,
      kill: ["limiter1"],
    },
    {
      title: LIMITS,
      text: "A real waiting room remembers your place in line and lets you in later; here you are only told to try again. A chosen seat also has to be held for one buyer while they pay, so that it can't be sold twice, and much of the work is keeping bots out.",
      highlight: ["limiter1", "db1"],
    },
  ],
};

const googleSearch: Lesson = {
  id: "google-search",
  title: "Google Search",
  summary: "The answer is prepared before you ask: read the web first, then look things up.",
  source: { label: "Google on how Search works", url: "https://developers.google.com/search/docs/fundamentals/how-search-works" },
  document: doc(
    20000,
    [
      client("client1", 1, 6, 0.95), client("crawler1", 0, 6, 0.05), node("lb1", "lb", M(1)), node("api1", "api", L(4)), node("cache1", "cache", { ...M(1), hitRate: 0.4, fallback: true }),
      node("search1", "search", L(3)), node("queue1", "queue", M(1)), node("worker1", "worker", L(1)),
    ],
    [edge("client1", "lb1"), edge("lb1", "api1"), edge("api1", "cache1"), edge("cache1", "search1"), edge("crawler1", "queue1"), edge("queue1", "worker1"), edge("worker1", "search1")],
    { client1: at(0, 0), lb1: at(1, 0), api1: at(2, 0), cache1: at(3, 0), search1: at(4, 0.7), crawler1: at(0, 1.4), queue1: at(1, 1.4), worker1: at(2, 1.4) },
  ),
  stops: [
    {
      title: "Searching",
      text: "Nobody searches the web itself. A search looks in search1, a ready-made index of it. cache1 answers the popular questions, and the rest go to search1, which is at {load:search1}. {success} succeed for {cost} a month.",
      highlight: ["cache1", "search1"],
    },
    {
      title: "Reading the web",
      text: "crawler1 isn't a person: it stands for the programs that fetch pages, {offered:queue1} a second. worker1 ({load:worker1}) reads each page and files its words in search1, long before anybody asks for them.",
      highlight: ["crawler1", "queue1", "worker1"],
    },
    {
      title: "The index stops learning",
      text: "With worker1 down, {success} still succeed. The index just stops learning: {offered:queue1} new pages a second wait in queue1, and results slowly go out of date.",
      highlight: ["worker1", "search1"],
      kill: ["worker1"],
    },
    {
      title: "An empty cache",
      text: "With cache1 down, every search goes to search1, which climbs to {load:search1}. {success} still succeed, because there was room to spare. A cache saves work, but plan for the day it's empty.",
      highlight: ["cache1", "search1"],
      kill: ["cache1"],
    },
    {
      title: LIMITS,
      text: "Google's index fills thousands of computers, and one search asks a great many of them at once and joins the answers. Here each search is a single lookup. Finding the pages is also only half the job: putting the best one first is the other half, and the model says nothing about it.",
      highlight: ["search1"],
    },
  ],
};

const chatgpt: Lesson = {
  id: "chatgpt",
  title: "ChatGPT",
  summary: "One slow, expensive step decides what everything costs and how many people fit.",
  source: { label: "OpenAI on its chat database (2026)", url: "https://openai.com/index/scaling-postgresql/" },
  document: doc(
    6000,
    [
      client("client1", 0.5, 1), node("limiter1", "limiter", { limit: 150, latencyMs: 1, monthlyUsd: 20 }), node("api1", "api", M(2)), sql("db1", { readReplicas: 2 }),
      node("gpu1", "api", { ...L(20), assumptions: { workMs: 1000, waitMs: 0, pricePerUnit: 500 } }),
    ],
    [edge("client1", "limiter1"), edge("limiter1", "api1"), edge("api1", "gpu1", "writes"), edge("api1", "db1")],
    { client1: at(0, 0.6), limiter1: at(1, 0.6), api1: at(2, 0.6), gpu1: at(3.2, 0), db1: at(3.2, 1.2) },
  ),
  stops: [
    {
      title: "Where the money goes",
      text: "Opening an old chat is a quick lookup in db1 ({load:db1}). Sending a message needs gpu1 to write the answer, which takes a whole second of computing here. So {offered:gpu1} messages a second put twenty machines at {load:gpu1}, and nearly all of the {cost} a month goes on them.",
      highlight: ["gpu1", "db1"],
    },
    {
      title: "Everyone wants a turn",
      text: "At {users} users limiter1 lets {served:client1} of requests through and asks the other {throttled:client1} to try again later. gpu1 is nearly full ({load:gpu1}), while db1 is at {load:db1}. Usage limits protect the one part you can't quickly buy more of.",
      highlight: ["limiter1", "gpu1"],
      users: 12000,
    },
    {
      title: "No answers",
      text: "With gpu1 down nobody gets an answer, but old chats still open: {success} succeed.",
      highlight: ["gpu1", "db1"],
      kill: ["gpu1"],
    },
    {
      title: LIMITS,
      text: "Only the database here follows something OpenAI has described: one main PostgreSQL database with nearly 50 copies for reading. The rest is our own sketch. A real answer appears word by word, a long question costs more than a short one, and one machine works on several answers at once.",
      highlight: ["gpu1", "db1"],
    },
  ],
};

const wikipedia: Lesson = {
  id: "wikipedia",
  title: "Wikipedia",
  summary: "Millions of readers, few editors: caches in front of caches keep it small and cheap.",
  source: { label: "Wikimedia on its own servers", url: "https://wikitech.wikimedia.org/wiki/MediaWiki_at_WMF" },
  document: doc(
    100000,
    [
      client("client1", 0.99), node("cdn1", "cdn", { ...M(1), hitRate: 0.9, fallback: true }), node("lb1", "lb", M(1)), node("api1", "api", M(4)),
      node("cache1", "cache", { ...M(1), hitRate: 0.8 }), sql("db1", { readReplicas: 2 }), node("queue1", "queue", M(1)), node("worker1", "worker", M(2)),
    ],
    [edge("client1", "cdn1", "reads"), edge("cdn1", "lb1"), edge("client1", "lb1", "writes"), edge("lb1", "api1"), edge("api1", "cache1", "reads"), edge("cache1", "db1", "reads"), edge("api1", "db1", "writes"), edge("api1", "queue1", "writes"), edge("queue1", "worker1")],
    { client1: at(0, 1), cdn1: at(1, 0), lb1: at(2, 1), api1: at(3, 1), cache1: at(4, 0), db1: at(5, 1), queue1: at(4, 2), worker1: at(5, 2) },
  ),
  stops: [
    {
      title: "Ask the nearest copy",
      text: "Most people read the same pages, so cdn1 answers most of the {offered:cdn1} reads a second from its copies. Only {offered:api1} requests a second reach the servers, edits included. cache1 catches most of what's left, and db1 is at {load:db1}. {success} succeed for {cost} a month.",
      highlight: ["cdn1", "cache1", "db1"],
    },
    {
      title: "Big news",
      text: "Big news: {users} users, nearly twice as many. cdn1 is only at {load:cdn1}, but the servers are at {load:api1}. {success} still succeed, just.",
      highlight: ["cdn1", "api1"],
      users: 180000,
    },
    {
      title: "Without the first cache",
      text: "With cdn1 down every reader goes to the servers: {load:api1} of what they can do, and {success} succeed. The CDN isn't there to make a good site faster; the site can't run without it.",
      highlight: ["cdn1", "api1"],
      kill: ["cdn1"],
    },
    {
      title: LIMITS,
      text: "An edit makes the stored copies of that page wrong, so they have to be thrown away everywhere, and quickly. In the model a copy is never out of date. Wikimedia also keeps its caches in seven data centres around the world; here there is one. The hit rates are ours: we found no published figure.",
      highlight: ["cdn1", "cache1"],
    },
  ],
};

export const APPS: Lesson[] = [youtube, whatsapp, uber, googleDocs, dropbox, amazon, ticketmaster, googleSearch, chatgpt, wikipedia];
