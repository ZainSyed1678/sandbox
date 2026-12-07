import { useStore } from "zustand";
import { createDesignStore, type DesignState } from "./design";

/** The one design being edited in this tab. */
export const designStore = createDesignStore();

export function useDesign<T>(selector: (state: DesignState) => T): T {
  return useStore(designStore, selector);
}
