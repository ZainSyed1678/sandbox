// The "How it works" tour: a script of real editor actions, played on the real editor by components/Tour.tsx.
// This module is pure: it knows what each step does to a design, not how the step is animated.
import { analyze } from "../engine/analyze";
import type { Carries } from "../engine/types";
import { fillText } from "../learn/lessons";
import { createDesignStore, toModel, type DesignState, type NodeType, type Point } from "../store/design";
import { toDocument, type SavedDocument } from "../store/document";

export type Step =
  /** Point to something and outline it; changes nothing. */
  | { do: "point"; at: { palette: string } | { node: string } | { heading: string } | { result: true } }
  | { do: "add"; type: NodeType; id: string }
  | { do: "move"; id: string; to: Point }
  | { do: "connect"; from: string; to: string }
  /** Click a card or a connection: its settings open in the panel. */
  | { do: "open"; id: string }
  | { do: "overview" }
  /** Change one field of the open card or connection. `field` is the label on the panel. */
  | { do: "set"; field: string; key: string; value: number | string | boolean; shown?: string }
  | { do: "users"; to: number }
  | { do: "killPrimary"; id: string; down: boolean }
  /** Draw the route a request takes, connection by connection. */
  | { do: "trace"; edges: string[] }
  /** The guide waves; changes nothing. */
  | { do: "wave" };

export interface Moment {
  /** One caption; live values use the lessons' placeholders (D29b). */
  text: string;
  /** The components the camera frames. */
  look: string[];
  steps: Step[];
}

export interface Chapter {
  title: string;
  moments: Moment[];
}

/** Where each card is dropped (20px grid). db1 starts beside api1 and later moves over to make room for the cache. */
export const SPOTS: Record<string, Point> = {
  client1: { x: 0, y: 240 },
  lb1: { x: 260, y: 240 },
  api1: { x: 520, y: 240 },
  db1: { x: 780, y: 240 },
  cdn1: { x: 260, y: 0 },
  cache1: { x: 820, y: 140 },
  queue1: { x: 820, y: 460 },
  worker1: { x: 1060, y: 460 },
  storage1: { x: 1320, y: 0 },
};
const DB_MOVED: Point = { x: 1060, y: 240 };

const add = (type: NodeType, id: string): Step => ({ do: "add", type, id });
const connect = (from: string, to: string): Step => ({ do: "connect", from, to });
const open = (id: string): Step => ({ do: "open", id });
const set = (field: string, key: string, value: number | string | boolean, shown?: string): Step => ({ do: "set", field, key, value, ...(shown ? { shown } : {}) });
const carries = (edge: string, value: Carries): Step[] => [open(edge), set("Carries", "carries", value, value === "reads" ? "Reads only" : "Writes only")];

const START = ["client1", "lb1", "api1", "db1"];
const ALL = Object.keys(SPOTS);

export const CHAPTERS: Chapter[] = [
  {
    title: "Add parts",
    moments: [
      {
        text: "Everything you build with is on the left, grouped by the job it does.",
        look: START,
        steps: ["Traffic", "Compute", "Data", "Messaging"].map((palette): Step => ({ do: "point", at: { palette } })),
      },
      {
        text: "Let's design Instagram. Drag a part onto the pad, starting with the people using it: a Client.",
        look: START,
        steps: [add("client", "client1")],
      },
      {
        text: "Add a load balancer to share out requests, an API server to handle them, and a SQL database to keep users and posts.",
        look: START,
        steps: [add("lb", "lb1"), add("api", "api1"), add("sql", "db1")],
      },
    ],
  },
  {
    title: "Connect them",
    moments: [
      {
        text: "Drag from a card's right terminal to the next card's left terminal. Requests flow that way.",
        look: START,
        steps: [connect("client1", "lb1"), connect("lb1", "api1"), connect("api1", "db1")],
      },
      {
        text: "The numbers appear at once. {users} users send {offered:lb1} requests a second, api1 is at {load:api1}, and only {success} succeed.",
        look: ["lb1", "api1", "db1"],
        steps: [{ do: "point", at: { node: "api1" } }, { do: "point", at: { result: true } }],
      },
    ],
  },
  {
    title: "Set values",
    moments: [
      {
        text: "Click a card to open its settings. People scroll far more than they post, so make 0.95 of requests reads.",
        look: START,
        steps: [open("client1"), set("Reads", "readRatio", 0.95)],
      },
      {
        text: "Give api1 three instances to share the work. Its load falls to {load:api1}, but now db1 is full.",
        look: ["lb1", "api1", "db1"],
        steps: [open("api1"), set("Instances", "instances", 3)],
      },
      {
        text: "Size works the same way. A large db1 runs at {load:db1}, and now {success} of requests succeed.",
        look: ["lb1", "api1", "db1"],
        steps: [open("db1"), set("Size", "size", "L", "Large")],
      },
      {
        text: "The Users slider is the big dial. At {users} users, api1 is at {load:api1} and only {success} get through.",
        look: START,
        steps: [{ do: "overview" }, { do: "users", to: 100_000 }, { do: "point", at: { result: true } }],
      },
    ],
  },
  {
    title: "Design Instagram",
    moments: [
      {
        text: "Photos first. Object storage keeps the originals, and a CDN keeps copies of the popular ones.",
        look: ["client1", "storage1", "db1"],
        steps: [add("cdn", "cdn1"), add("objectStorage", "storage1"), connect("client1", "cdn1"), connect("cdn1", "storage1")],
      },
      {
        text: "Connections have settings too. Only photo views use the CDN, so this one carries reads.",
        look: ["client1", "cdn1", "lb1"],
        steps: carries("client1->cdn1", "reads"),
      },
      {
        text: "Next, the feed. Move db1 over and put a cache in between to answer most of the reads.",
        look: ["api1", "cache1", "worker1"],
        steps: [{ do: "move", id: "db1", to: DB_MOVED }, add("cache", "cache1"), connect("api1", "cache1"), connect("cache1", "db1")],
      },
      {
        text: "Reads go through the cache, writes go straight to db1. With a hit rate of 0.9, one read in ten still needs the database.",
        look: ["api1", "cache1", "worker1"],
        steps: [...carries("api1->cache1", "reads"), ...carries("api1->db1", "writes"), open("cache1"), set("Hit rate", "hitRate", 0.9)],
      },
      {
        text: "New photos need resizing, which is slow. A queue takes the job and a worker does it later, so nobody waits.",
        look: ["api1", "queue1", "storage1"],
        steps: [add("queue", "queue1"), add("worker", "worker1"), connect("api1", "queue1"), connect("queue1", "worker1"), connect("worker1", "storage1"), ...carries("api1->queue1", "writes")],
      },
      {
        text: "The shape is right, but it's too small. With nothing selected, the panel lists what to change and what that costs.",
        look: ALL,
        steps: [{ do: "overview" }, { do: "point", at: { heading: "Fix it: capacity" } }],
      },
      {
        text: "Work down the list. Every part ends up under the 70% target and {success} of requests succeed, for {cost} a month at example prices.",
        look: ALL,
        steps: [
          open("api1"), set("Size", "size", "L", "Large"), set("Instances", "instances", 15),
          open("lb1"), set("Instances", "instances", 2),
          open("worker1"), set("Instances", "instances", 8),
          open("db1"), set("Read replicas", "readReplicas", 2),
          { do: "overview" },
        ],
      },
    ],
  },
  {
    title: "Follow a request",
    moments: [
      {
        text: "Scrolling the feed: through lb1 to api1, and cache1 usually has the answer. Only the misses go on to db1.",
        look: ALL,
        steps: [{ do: "trace", edges: ["client1->lb1", "lb1->api1", "api1->cache1", "cache1->db1"] }],
      },
      {
        text: "Loading a photo: cdn1 answers most views and storage1 answers the rest. Your API servers never see them.",
        look: ALL,
        steps: [{ do: "trace", edges: ["client1->cdn1", "cdn1->storage1"] }],
      },
      {
        text: "Posting a photo: api1 saves the post in db1 and queues the resizing. worker1 stores the result while the user scrolls on.",
        look: ALL,
        steps: [{ do: "trace", edges: ["client1->lb1", "lb1->api1", "api1->db1", "api1->queue1", "queue1->worker1", "worker1->storage1"] }],
      },
    ],
  },
  {
    title: "Test a failure",
    moments: [
      {
        text: "What if the main database dies? Turn on Failover for db1, then kill its primary.",
        look: ["api1", "cache1", "worker1"],
        steps: [open("db1"), set("Failover", "failover", true), { do: "killPrimary", id: "db1", down: true }],
      },
      {
        text: "A replica took over and {success} of requests still succeed. That's what the extra copies pay for.",
        look: ["api1", "cache1", "worker1"],
        steps: [{ do: "point", at: { node: "db1" } }, { do: "point", at: { result: true } }],
      },
      {
        text: "Your turn. Open this design and change it, or start from an empty pad. It's a simplified model, not Instagram's real system.",
        look: ALL,
        steps: [{ do: "killPrimary", id: "db1", down: false }, { do: "overview" }, { do: "wave" }],
      },
    ],
  },
];

type Store = ReturnType<typeof createDesignStore>;

/** What a step does to the design. The player animates the guide, then calls this; a jump calls it without her. */
export function applyStep(store: Store, step: Step): void {
  const s = store.getState();
  switch (step.do) {
    case "add": {
      const id = s.addNode(step.type, SPOTS[step.id]!);
      if (id !== step.id) throw new Error(`The tour expected ${step.id}, the sandbox made ${id}.`);
      return;
    }
    case "move":
      return s.moveNode(step.id, step.to);
    case "connect":
      s.connect(step.from, step.to);
      return;
    case "open":
      return s.select({ kind: step.id.includes("->") ? "edge" : "node", id: step.id });
    case "overview":
      return s.select(null);
    case "set": {
      if (!s.selected) return;
      const patch = { [step.key]: step.value };
      return s.selected.kind === "edge" ? s.updateEdge(s.selected.id, patch) : s.updateNode(s.selected.id, patch);
    }
    case "users":
      return s.setUsers(step.to);
    case "killPrimary":
      return s.setPrimaryKilled(step.id, step.down);
  }
}

/** One moment, ready to play: its caption with live values, and the design before its first step and after its last. */
export interface Shot extends Moment {
  chapter: number;
  before: Pick<DesignState, "settings" | "nodes" | "edges" | "positions" | "selected">;
  after: Shot["before"];
}

const snapshot = ({ settings, nodes, edges, positions, selected }: DesignState): Shot["before"] => ({ settings, nodes, edges, positions, selected });

/** Run the whole script once, off screen, so any moment can be opened directly. A caption's live values describe the end of its moment. */
export function shots(chapters: Chapter[] = CHAPTERS): Shot[] {
  const store = createDesignStore();
  return chapters.flatMap((c, chapter) =>
    c.moments.map((m): Shot => {
      const before = snapshot(store.getState());
      for (const step of m.steps) applyStep(store, step);
      const after = snapshot(store.getState());
      const model = toModel(after);
      const r = analyze(model);
      return { ...m, chapter, text: r.status === "invalid" ? m.text : fillText(model, r, m.text), before, after };
    }),
  );
}

/** The finished design, for "Open in the sandbox" (D29d): editable, nothing down, all of it in view. */
export function finishedDocument(all: Shot[]): SavedDocument {
  return toDocument({ ...all.at(-1)!.after, viewport: { x: 20, y: 120, zoom: 0.47 }, notes: [], readOnly: false });
}
