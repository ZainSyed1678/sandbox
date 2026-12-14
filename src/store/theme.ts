/** Light or dark, a setting of this browser and not of the design: never in a saved, exported or shared document. */
export type Theme = "light" | "dark";
export const THEME_KEY = "sds:theme";

/** Runs in <head> before the first paint, so a dark page never flashes light: the saved choice, else the system's. */
export const THEME_SCRIPT = `(function(){var t;try{t=localStorage.getItem("${THEME_KEY}")}catch(e){}
if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
document.documentElement.dataset.theme=t})()`;

const listeners = new Set<() => void>();

export const subscribeTheme = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const currentTheme = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage refused: the choice lasts until the page is closed.
  }
  listeners.forEach((fn) => fn());
}
