// D38(e): this tab's Draft a design state. The repair loop and the engine checks are downloaded when a draft starts (D38d).
import { useStore } from "zustand";
import { designStore } from "../store/useDesign";
import { api } from "../tutor/useTutor";
import { createDraftStore, type DraftState } from "./store";

export const draftStore = createDraftStore(async (description, wanted, { signal, onProgress }) => {
  const { draftDesign } = await import("./draft");
  return draftDesign(api, description, wanted, { signal, onProgress });
});

let ours = false;
/** Open a draft, or put the student's design back, without counting as another design replacing the preview. */
export function asDraft(open: () => void) {
  ours = true;
  try {
    open();
  } finally {
    ours = false;
  }
}

// A template, an import or New replaced the preview: Keep mine has nothing left to go back to over.
designStore.subscribe((s, prev) => {
  if (s.opened !== prev.opened && !ours && draftStore.getState().kept) draftStore.getState().drop();
});

export function useDraft<T>(selector: (state: DraftState) => T): T {
  return useStore(draftStore, selector);
}
