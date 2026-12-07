// D25: the four starting designs. Each is a D23 saved document, opened through parseDocument like an import.
import asyncDesign from "./async.json";
import monolith from "./monolith.json";
import readHeavy from "./read-heavy.json";
import threeTier from "./three-tier.json";

export interface Template {
  id: string;
  title: string;
  /** One line for the menu: what the template teaches. */
  lesson: string;
  /** Untrusted until parsed: goes through parseDocument (D25a). */
  document: unknown;
}

export const TEMPLATES: Template[] = [
  { id: "monolith", title: "Monolith", lesson: "One server is the first wall", document: monolith },
  { id: "three-tier", title: "Classic 3-tier", lesson: "Replication makes the replica the bottleneck", document: threeTier },
  { id: "read-heavy", title: "Read-heavy", lesson: "A cache takes the reads off the database", document: readHeavy },
  { id: "async", title: "Async processing", lesson: "A backlog grows, yet every user succeeds", document: asyncDesign },
];
