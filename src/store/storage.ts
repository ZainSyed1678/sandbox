// D23c (M19): the autosave's access to browser storage. Browsers throw when storage is full or turned off;
// these return a result instead, so the editor keeps working and the refusal is reported once.

export const SAVE_KEY = "sds:design";

type Store = Pick<Storage, "getItem" | "setItem">;

export const SAVE_REFUSED = {
  title: "Your design isn't being saved in this browser.",
  errors: ["This browser refused to store it (storage is full or turned off). Use Export to keep a copy."],
};

/** The saved text (null if none), or ok: false if the browser refuses to read storage. */
export function readSaved(storage: () => Store, key = SAVE_KEY): { ok: true; text: string | null } | { ok: false } {
  try {
    return { ok: true, text: storage().getItem(key) };
  } catch {
    return { ok: false };
  }
}

/** A save function that reports the first refusal ("failed"), then "stillFailing" until a write succeeds again. */
export function createSaver(storage: () => Store, key = SAVE_KEY) {
  let failing = false;
  return (text: string): "saved" | "failed" | "stillFailing" => {
    try {
      storage().setItem(key, text);
      failing = false;
      return "saved";
    } catch {
      if (failing) return "stillFailing";
      failing = true;
      return "failed";
    }
  };
}
