// D42f (M58): which lessons are finished, kept in this browser. Only ever added to.
import { createSaver, readSaved } from "./storage";

export const LESSONS_KEY = "sds:lessons";

type Store = Pick<Storage, "getItem" | "setItem">;

/** Ascending and unique. Without the list of lessons (the sandbox doesn't download them), anything shaped like an id is kept. */
const known = (ids: unknown[], lessons?: string[]) =>
  [...new Set(ids.filter((id): id is string => typeof id === "string" && (lessons ? lessons.includes(id) : /^[\w-]{1,60}$/.test(id))))].sort();

/** Read leniently, like scenario progress (D28d): damaged or refused storage is no progress. */
export function readLessons(storage: () => Store, lessons?: string[]): string[] {
  const saved = readSaved(storage, LESSONS_KEY);
  if (!saved.ok || saved.text === null) return [];
  try {
    const raw: unknown = JSON.parse(saved.text);
    return Array.isArray(raw) ? known(raw, lessons) : [];
  } catch {
    return [];
  }
}

/** Reads again before writing, so two open tabs don't undo each other. */
export function addLessons(storage: () => Store, ids: string[], finished: string[], lessons?: string[]): { finished: string[]; saved: boolean } {
  const all = known([...finished, ...readLessons(storage, lessons), ...ids], lessons);
  return { finished: all, saved: createSaver(storage, LESSONS_KEY)(JSON.stringify(all)) === "saved" };
}

export const finishLesson = (storage: () => Store, id: string, finished: string[], lessons: string[]) => addLessons(storage, [id], finished, lessons);

/** D42f: signing out of a shared computer. */
export const clearLessons = (storage: () => Store) => createSaver(storage, LESSONS_KEY)("[]");

/** "3 of 12 finished", counting only the items in this list. */
export const countText = (finished: string[], list: string[]): string => `${list.filter((id) => finished.includes(id)).length} of ${list.length} finished`;
