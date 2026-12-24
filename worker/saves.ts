// D42(e–f): a signed-in person's cloud designs and finished progress. Every query names the user, so nobody reaches someone else's.
import { z } from "zod";
import { readBody, Refusal } from "./handler";

const MAX_DESIGNS = 20;
const MAX_DOCUMENT_BYTES = 100 * 1024;
/** A document travels as text inside JSON, which can double it: every quote gains a backslash. */
const MAX_REQUEST_BYTES = 256 * 1024;
const SAVES_PER_DAY = 200;
/** Far more lessons and scenarios than the app has; it only stops a script from filling the database. */
const MAX_PROGRESS = 200;

const New = z.strictObject({ name: z.string().trim().min(1).max(80), document: z.string() });
const Replacement = z.strictObject({ revision: z.number().int(), document: z.string() });
const Items = z.array(z.string().regex(/^[\w-]{1,60}$/)).max(100);
const Finished = z.strictObject({ scenario: Items, lesson: Items });

/** Size and JSON only. The browser checks what the design says when it opens it (D23b). */
function checkDocument(text: string) {
  if (new TextEncoder().encode(text).length > MAX_DOCUMENT_BYTES) throw new Refusal("TOO_LARGE");
  try {
    JSON.parse(text);
  } catch {
    throw new Refusal("BAD_REQUEST");
  }
}

/** One statement, so saves sent at the same moment can't pass the limit together. */
async function countSave(db: D1Database, user: number, now: number) {
  const day = new Date(now).toISOString().slice(0, 10);
  const counted = await db
    .prepare("UPDATE users SET saves = CASE WHEN saves_day = ?1 THEN saves + 1 ELSE 1 END, saves_day = ?1 WHERE id = ?2 AND (saves_day <> ?1 OR saves < ?3) RETURNING saves")
    .bind(day, user, SAVES_PER_DAY)
    .first();
  if (!counted) throw new Refusal("SAVE_LIMIT");
}

async function create(request: Request, db: D1Database, user: number, now: number) {
  const { name, document } = await readBody(request, New, MAX_REQUEST_BYTES);
  checkDocument(document);
  await countSave(db, user, now);
  const made = await db
    .prepare("INSERT INTO designs (user_id, name, document, revision, updated) SELECT ?1, ?2, ?3, 1, ?4 WHERE (SELECT count(*) FROM designs WHERE user_id = ?1) < ?5 RETURNING id, name, revision")
    .bind(user, name, document, now, MAX_DESIGNS)
    .first();
  if (!made) throw new Refusal("DESIGN_LIMIT");
  return made;
}

async function replace(request: Request, db: D1Database, user: number, now: number, id: number) {
  const { revision, document } = await readBody(request, Replacement, MAX_REQUEST_BYTES);
  checkDocument(document);
  await countSave(db, user, now);
  const saved = await db
    .prepare("UPDATE designs SET document = ?1, revision = revision + 1, updated = ?2 WHERE id = ?3 AND user_id = ?4 AND revision = ?5 RETURNING id, name, revision")
    .bind(document, now, id, user, revision)
    .first();
  if (saved) return saved;
  const exists = await db.prepare("SELECT id FROM designs WHERE id = ? AND user_id = ?").bind(id, user).first();
  throw new Refusal(exists ? "CONFLICT" : "NOT_FOUND");
}

/** Adds what is new and answers with everything the account has. Nothing is ever removed. */
async function mergeProgress(request: Request, db: D1Database, user: number) {
  const finished = await readBody(request, Finished);
  const adds = (["scenario", "lesson"] as const)
    .filter((kind) => finished[kind].length > 0)
    .map((kind) =>
      db
        .prepare("INSERT OR IGNORE INTO progress (user_id, kind, item) SELECT ?1, ?2, value FROM json_each(?3) WHERE (SELECT count(*) FROM progress WHERE user_id = ?1) < ?4")
        .bind(user, kind, JSON.stringify(finished[kind]), MAX_PROGRESS),
    );
  if (adds.length > 0) await db.batch(adds);
  const { results } = await db.prepare("SELECT kind, item FROM progress WHERE user_id = ? ORDER BY kind, item").bind(user).all<{ kind: string; item: string }>();
  const of = (kind: string) => results.filter((r) => r.kind === kind).map((r) => r.item);
  return { scenario: of("scenario"), lesson: of("lesson") };
}

export async function handleSaves(route: string, request: Request, db: D1Database, user: number, now: number): Promise<object> {
  if (route === "POST /api/progress") return mergeProgress(request, db, user);
  if (route === "POST /api/designs") return create(request, db, user, now);
  if (route === "GET /api/designs") {
    const { results } = await db.prepare("SELECT id, name, revision, updated FROM designs WHERE user_id = ? ORDER BY updated DESC, id").bind(user).all();
    return { designs: results };
  }
  const match = /^(GET|PUT|DELETE) \/api\/designs\/(\d{1,15})$/.exec(route);
  if (!match) throw new Refusal("BAD_REQUEST");
  const id = Number(match[2]);
  if (match[1] === "PUT") return replace(request, db, user, now, id);
  const sql = match[1] === "GET" ? "SELECT id, name, revision, document FROM designs WHERE id = ? AND user_id = ?" : "DELETE FROM designs WHERE id = ? AND user_id = ? RETURNING id";
  const found = await db.prepare(sql).bind(id, user).first();
  if (!found) throw new Refusal("NOT_FOUND");
  return found;
}
