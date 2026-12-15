// D34c, D35f: Cloudflare Turnstile in the browser. Its script loads only when the first question is asked.
import { TutorError } from "./api";

/**
 * PLACEHOLDER: the live site's Turnstile site key. Until it is filled in, the tutor is off everywhere except localhost.
 * To switch it on: create a widget for the site at dash.cloudflare.com → Turnstile, paste its site key here (it is public),
 * and store its secret key with `npx wrangler secret put TURNSTILE_SECRET`, plus any long random text as SESSION_SECRET.
 */
const LIVE_SITE_KEY = "";
/** Cloudflare's published test key: always passes, and only works with the matching test secret in .dev.vars. */
const TEST_SITE_KEY = "1x00000000000000000000AA";

const siteKey = () => (["localhost", "127.0.0.1"].includes(window.location.hostname) ? TEST_SITE_KEY : LIVE_SITE_KEY);
export const tutorIsSetUp = () => siteKey() !== "";

interface Turnstile {
  render: (box: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
}
let script: Promise<Turnstile> | null = null;
function load(): Promise<Turnstile> {
  script ??= new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    el.onload = () => resolve((window as unknown as { turnstile: Turnstile }).turnstile);
    el.onerror = () => {
      script = null; // blocked or offline: try again with the next question
      reject(new TutorError("BOT_CHECK_FAILED"));
    };
    document.head.append(el);
  });
  return script;
}

/** Where Turnstile shows its checkbox, on the rare visit that needs one. */
export const CHECK_BOX_ID = "tutor-bot-check";

export async function passBotCheck(): Promise<string> {
  if (!tutorIsSetUp()) throw new TutorError("NOT_SET_UP");
  const turnstile = await load();
  const box = document.getElementById(CHECK_BOX_ID);
  if (!box) throw new TutorError("BOT_CHECK_FAILED"); // the Tutor tab was closed
  return new Promise((resolve, reject) => {
    const done = (settle: () => void) => {
      settle();
      setTimeout(() => turnstile.remove(id)); // not inside Turnstile's own callback
    };
    const id = turnstile.render(box, {
      sitekey: siteKey(),
      appearance: "interaction-only",
      callback: (token: string) => done(() => resolve(token)),
      "error-callback": () => {
        done(() => reject(new TutorError("BOT_CHECK_FAILED")));
        return true; // handled: no console noise
      },
    });
  });
}
