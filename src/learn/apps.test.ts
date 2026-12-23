// D41d: the ten app lessons, with the numbers hand-calculated before running.
import { describe, expect, it } from "vitest";
import { APPS } from "./apps";
import { LESSONS } from "./index";
import { padAt, situation, validateLesson } from "./lessons";

/** Every stop but the last (the limits, fixed prose). */
const read = (id: string) => {
  const lesson = APPS.find((l) => l.id === id)!;
  return lesson.stops.slice(0, -1).map((_, i) => {
    const pad = padAt(lesson, i);
    if (!pad.ok) throw new Error(pad.problem);
    return [situation(pad.doc.model), pad.text];
  });
};

describe("D41 popular apps", () => {
  it("ten, after the basics, each with a published basis", () => {
    expect(APPS.map((l) => l.id)).toEqual(["youtube", "whatsapp", "uber", "google-docs", "dropbox", "amazon", "ticketmaster", "google-search", "chatgpt", "wikipedia"]);
    expect(LESSONS.slice(-10)).toEqual(APPS);
    for (const l of APPS) expect(l.source?.url, l.id).toMatch(/^https:\/\//);
  });
  it("a source that isn't https is a problem", () => {
    expect(validateLesson({ ...APPS[0]!, source: { label: "x", url: "javascript:alert(1)" } })).toEqual(["The source isn't an https link."]);
  });
  it("YouTube", () => {
    expect(read("youtube")).toEqual([
      ["40,000 users", "Almost everyone is watching. cdn1 answers 3,996 video requests a second from its copies, so storage1, which holds every video, handles only 220 a second. 100% succeed for $2,480 a month."],
      ["40,000 users", "About one request in a thousand is an upload: 4 a second. Each one is quick to accept, but then has to be made again in four sizes, for phones, laptops and TVs. That takes 2 seconds of computing each, so worker1's four large machines are at 50%."],
      ["40,000 users, worker1 down", "With worker1 down, new videos wait in queue1, 4 more every second. Watching isn't touched, and uploading still works: 100% succeed. A video that says \"processing\" is a queue doing its job."],
    ]);
  });
  it("WhatsApp", () => {
    expect(read("whatsapp")).toEqual([
      ["20,000 users", "Each message goes to about three devices, so queue1 gets 6,000 deliveries a second. nosql1 is a waiting room, not an archive: messages stay only until they're delivered. 100% succeed for $3,800 a month."],
      ["40,000 users", "At midnight on New Year's Eve, 40,000 users write at once. gateway1 (80%) and api1 (88%) still take every message: 100% succeed. worker1 is at 150%, so messages arrive late, but none are lost."],
      ["20,000 users, push1 down", "push1 is the phone maker's own service that wakes a sleeping phone. With it down 100% still succeed: messages wait in nosql1 until the app is opened."],
    ]);
  });
  it("Uber", () => {
    expect(read("uber")).toEqual([
      ["20,000 users", "Drivers' phones report where they are 1,000 times a second, and riders make 800 requests a second. nosql1 keeps only the latest position of each car, filed under a cell of the map. Finished trips are different: they must never be lost, so they go to db1, just 80 a second. $2,240 a month."],
      ["20,000 users", "The nearest car may be just across a cell's edge, so each search looks in the rider's cell and the six around it. Seven lookups per search is why nosql1 handles 6,040 a second (37%), far more than anyone asked for."],
      ["60,000 users", "At 60,000 users nosql1 is at 113% and drops about one lookup in eight. Drivers hardly notice: 88% succeed, and a fresh position follows soon. A rider's search needs all seven answers, so only 47% of riders' requests succeed."],
      ["20,000 users, nosql1 down", "With nosql1 down nobody can find a car: 10% of riders' requests succeed, all of them trips being saved. db1 still gets its 80 a second, so no trip is lost, and nosql1 fills up again as drivers report in."],
    ]);
  });
  it("Google Docs", () => {
    expect(read("google-docs")).toEqual([
      ["4,000 users", "Typing sends small changes, not the whole document. api1 puts them in order, adjusts the ones that clash, and adds each to the end of a list in nosql1: 2,000 requests a second (50%), nine in ten of them edits. 100% succeed for $1,300 a month."],
      ["4,000 users", "A document is its list of changes, and replaying a long list is slow. So once in every twenty edits worker1 saves a finished copy to storage1: 90 a second. Opening a document then takes the latest copy plus the few changes since."],
      ["4,000 users, storage1 down", "With storage1 down nobody can open a document, but people already typing carry on, because edits only need nosql1: 90% succeed. The copies can be made again from the list; the list is what matters."],
    ]);
  });
  it("Dropbox", () => {
    expect(read("dropbox")).toEqual([
      ["10,000 users", "A file is cut into blocks. The blocks go through api2 to storage1 (4,000 a second); db1 only keeps the list of which blocks make up which file (1,000 a second). Heavy bytes and small facts need different machines. 100% succeed for $2,900 a month."],
      ["10,000 users", "Each saved file goes on queue1 (500 a second), and worker1 (62%) tells your other devices there is something new. They fetch only the blocks that changed, not the whole file."],
      ["10,000 users, db1 down", "With db1 down, storage1 still moves 4,000 blocks a second, yet 0% of requests succeed. Without the list, nobody knows which blocks belong to which file. That is why db1 is split in two and needs the most care."],
    ]);
  });
  it("Amazon", () => {
    expect(read("amazon")).toEqual([
      ["20,000 users", "api1 builds each page by asking other services: products from cache1, results from search1 (67%), your basket from cart1 (25%). Each has its own data and can grow alone. 100% succeed for $2,720 a month."],
      ["20,000 users", "An order is saved in db1 and announced once on topic1: 200 a second. stock1, ship1 and email1 each get a copy and work at their own pace (66%). The shopper doesn't wait for any of them."],
      ["20,000 users, email1 down", "With email1 down, confirmations pile up, 200 a second, while stock and shipping carry on. 100% succeed. Adding a fourth job later means adding a subscriber, not changing the checkout."],
      ["20,000 users, search1 down", "With search1 down 10% succeed: here every page waits for every service, so one failure breaks them all. The more services a page needs, the more it must be able to leave one out."],
    ]);
  });
  it("Ticketmaster", () => {
    expect(read("ticketmaster")).toEqual([
      ["2,000 users", "On a quiet day 200 requests a second arrive and limiter1 lets them all in. One in five is a purchase, so pay1, the payment provider, gets 40 a second (40%). 100% succeed for $580 a month."],
      ["40,000 users", "A big tour goes on sale and 4,000 requests a second arrive. limiter1 lets in 10% and tells the other 90% to wait. Behind it everything is calm: pay1 is at 80% and db1 at 40%. The limit was chosen so that pay1 can keep up."],
      ["40,000 users, limiter1 down", "Everyone comes in through limiter1, so with it down 0% succeed, although every part behind it is healthy. The door has to be the most reliable part of all."],
    ]);
  });
  it("Google Search", () => {
    expect(read("google-search")).toEqual([
      ["20,000 users", "Nobody searches the web itself. A search looks in search1, a ready-made index of it. cache1 answers the popular questions, and the rest go to search1, which is at 51%. 100% succeed for $2,140 a month."],
      ["20,000 users", "crawler1 isn't a person: it stands for the programs that fetch pages, 100 a second. worker1 (50%) reads each page and files its words in search1, long before anybody asks for them."],
      ["20,000 users, worker1 down", "With worker1 down, 100% still succeed. The index just stops learning: 100 new pages a second wait in queue1, and results slowly go out of date."],
      ["20,000 users, cache1 down", "With cache1 down, every search goes to search1, which climbs to 83%. 100% still succeed, because there was room to spare. A cache saves work, but plan for the day it's empty."],
    ]);
  });
  it("ChatGPT", () => {
    expect(read("chatgpt")).toEqual([
      ["6,000 users", "Opening an old chat is a quick lookup in db1 (7%). Sending a message needs gpu1 to write the answer, which takes a whole second of computing here. So 50 messages a second put twenty machines at 62%, and nearly all of the $40,820 a month goes on them."],
      ["12,000 users", "At 12,000 users limiter1 lets 75% of requests through and asks the other 25% to try again later. gpu1 is nearly full (93%), while db1 is at 11%. Usage limits protect the one part you can't quickly buy more of."],
      ["6,000 users, gpu1 down", "With gpu1 down nobody gets an answer, but old chats still open: 50% succeed."],
    ]);
  });
  it("Wikipedia", () => {
    expect(read("wikipedia")).toEqual([
      ["100,000 users", "Most people read the same pages, so cdn1 answers most of the 9,900 reads a second from its copies. Only 1,090 requests a second reach the servers, edits included. cache1 catches most of what's left, and db1 is at 19%. 100% succeed for $1,480 a month."],
      ["180,000 users", "Big news: 180,000 users, nearly twice as many. cdn1 is only at 17%, but the servers are at 98%. 100% still succeed, just."],
      ["100,000 users, cdn1 down", "With cdn1 down every reader goes to the servers: 500% of what they can do, and 20% succeed. The CDN isn't there to make a good site faster; the site can't run without it."],
    ]);
  });
});
