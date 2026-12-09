// D29d: "Open in the sandbox" hands a lesson's design from /learn to / through this tab's sessionStorage.
// Browsers can refuse storage; these return a result instead of throwing.

export const OPEN_KEY = "sds:open";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Whether the document was stored for the sandbox to pick up. */
export function sendToSandbox(storage: () => Store, doc: unknown): boolean {
  try {
    storage().setItem(OPEN_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

/** The handed-over text, once: it is removed as it is read. null when there is none or storage refuses. */
export function takeHandoff(storage: () => Store): string | null {
  try {
    const text = storage().getItem(OPEN_KEY);
    if (text !== null) storage().removeItem(OPEN_KEY);
    return text;
  } catch {
    return null;
  }
}
