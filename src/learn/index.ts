// D29: the lessons that ship. Documents are D23 saved documents, untrusted until parsed (like templates, D25a).
import monolith from "../templates/monolith.json";
import type { Lesson } from "./lessons";

/** D29e: client1 → api1 (1 × M) → db1 (M, no replicas). */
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
  ],
};

export const LESSONS: Lesson[] = [monolithLesson];
