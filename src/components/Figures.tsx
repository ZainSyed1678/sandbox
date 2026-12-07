import { Fragment } from "react";
import type { Level } from "./describe";

/** Text with "→" drawn as a small arrow: Overpass has no arrow glyph. Screen readers hear "to". */
export function Txt({ children }: { children: string }) {
  const parts = children.split("→");
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <>
              <svg viewBox="0 0 14 8" aria-hidden className="inline-block h-[0.7em] w-[1.1em] fill-none stroke-current align-[0.05em]" strokeWidth={1.25}>
                <path d="M0 4h13M10 1l3 3-3 3" />
              </svg>
              <span className="sr-only">to</span>
            </>
          )}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/** Load on a 0–200% track: solid to 100%, hatched beyond (dropped), a break mark past 200%. */
export function LoadBar({ load, level }: { load: number | null; level: Level }) {
  const x = load ?? 0;
  const at = Math.min(Math.max(x, 0), 2) * 50;
  return (
    <div className={`bar ${level === "hot" || level === "warm" ? level : ""}`} aria-hidden>
      <i style={{ width: `${Math.min(at, 50)}%` }} />
      {at > 50 && <i className="over" style={{ left: "50%", width: `${at - 50}%` }} />}
      <span className="tick target" style={{ left: "35%" }} />
      <span className="tick" style={{ left: "50%" }} />
      {x > 2 && <span className="brk" />}
    </div>
  );
}

export const toneOf = (level: Level) => (level === "hot" ? "text-hot" : level === "warm" ? "text-warm" : "");
