import { createAccount } from "./account";
import { createCloud } from "./cloud";
import { designStore } from "./useDesign";

/** D42: this tab's account and its cloud designs. */
export const account = createAccount();
export const cloud = createCloud(account.call);

// Whatever replaces the design on the pad, Save must no longer go to the cloud design that was there.
designStore.subscribe((s, prev) => {
  if (s.opened !== prev.opened) cloud.opened(null);
});
