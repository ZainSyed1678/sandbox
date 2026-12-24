// D42f (M58): which lessons are finished, kept in this browser. Only ever added to.
import { createSaver, readSaved } from "./storage";

export const LESSONS_KEY = "sds:lessons";

type Store = Pick<Storage, "getItem" | "setItem">;

/** Ascending and unique; anything that isn't a known lesson is dropped. */
const known = (ids: unknown[], lessons: string[]) => lessons.filter((id) => ids.includes(id)).sort();

/** Read leniently, like scenario progress (D28d): damaged or refused storage is no progress. */
export function readLessons(storage: () => Store, lessons: string[]): string[] {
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
export function finishLesson(storage: () => Store, id: string, finished: string[], lessons: string[]): { finished: string[]; saved: boolean } {
  const all = known([...finished, ...readLessons(storage, lessons), id], lessons);
  return { finished: all, saved: createSaver(storage, LESSONS_KEY)(JSON.stringify(all)) === "saved" };
}

/** "3 of 12 finished", counting only the items in this list. */
export const countText = (finished: string[], list: string[]): string => `${list.filter((id) => finished.includes(id)).length} of ${list.length} finished`;
