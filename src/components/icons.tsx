import type { ReactNode } from "react";
import type { NodeType } from "../store/design";

/** One duotone drawing per component, 24px grid: outlines, with a soft fill on the shapes of class "f". */
const DRAWINGS: Record<NodeType | "note", ReactNode> = {
  client: <><path className="f" d="M4 20.5c0-4.2 3.6-6.5 8-6.5s8 2.3 8 6.5z" /><circle className="f" cx="12" cy="7.5" r="4" /></>,
  dns: <><circle className="f" cx="12" cy="12" r="9" /><path d="M3 12h18" /><ellipse cx="12" cy="12" rx="4" ry="9" /></>,
  lb: <><path d="M8 12h6.5M7 10.5 15 5.5M7 13.5l8 5" /><circle className="f" cx="5.5" cy="12" r="3" /><circle className="f" cx="17.5" cy="4.5" r="2.5" /><circle className="f" cx="17.5" cy="12" r="2.5" /><circle className="f" cx="17.5" cy="19.5" r="2.5" /></>,
  cdn: <><path className="f" d="M7 15a4.5 4.5 0 0 1-.5-8.95A6 6 0 0 1 18 7.5 3.8 3.8 0 0 1 17.5 15z" /><path d="M12 11v10M8.8 18l3.2 3.2 3.2-3.2" /></>,
  gateway: <><path className="f" d="M4 21V10a8 8 0 0 1 16 0v11h-4V10.5a4 4 0 0 0-8 0V21z" /><path d="M12 21v-6M10 16.8l2-2 2 2" /></>,
  api: <><rect className="f" x="3" y="3.5" width="18" height="7" rx="1.5" /><rect className="f" x="3" y="13.5" width="18" height="7" rx="1.5" /><path d="M7 7h.01M7 17h.01M12 7h5M12 17h5" /></>,
  worker: <><path className="f" d="M10 3h4l.6 2.7 2 1.2 2.7-.8 2 3.4-2 1.9v1.2l2 1.9-2 3.4-2.7-.8-2 1.2L14 21h-4l-.6-2.7-2-1.2-2.7.8-2-3.4 2-1.9v-1.2l-2-1.9 2-3.4 2.7.8 2-1.2z" /><circle cx="12" cy="12" r="3" /></>,
  sql: <><path className="f" d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13" /><ellipse className="f" cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  nosql: <><path className="f" d="M5 2.5h9.5L19 7v14.5H5z" /><path d="M14.5 2.5V7H19M10 11l-2 2.7 2 2.7M14 11l2 2.7-2 2.7" /></>,
  search: <><circle className="f" cx="10.5" cy="10.5" r="7" /><path d="m15.8 15.8 5.2 5.2M7.5 9h6M7.5 12h4" /></>,
  cache: <path className="f" d="M13.5 2.5 4.5 14H12l-1.5 7.5L19.5 10H12z" />,
  objectStorage: <><path className="f" d="M3.5 6 6 19.5c.3 1.2 2.8 2 6 2s5.7-.8 6-2L20.5 6" /><ellipse className="f" cx="12" cy="6" rx="8.5" ry="3" /></>,
  queue: <><rect className="f" x="2" y="6.5" width="5" height="11" rx="1" /><rect className="f" x="9.5" y="6.5" width="5" height="11" rx="1" /><path d="M17.5 12H22M19.8 9.5l2.5 2.5-2.5 2.5" /></>,
  limiter: <><path className="f" d="M3 4h18l-7 8.5V20l-4-2.5v-5z" /><path d="M7 7.5h10" /></>,
  external: <><path className="f" d="M4 8h12v12.5H4z" /><path d="M12.5 11.5 21 3M15 3h6v6" /></>,
  topic: <><circle className="f" cx="5.5" cy="12" r="3.5" /><path d="M9 12h12M8.5 9.8 19 4M8.5 14.2 19 20M18.5 9.5 21 12l-2.5 2.5M15.8 3.6 19.4 3.8 18 7.1M15.8 20.4l3.6-.2L18 16.9" /></>,
  note: <><path className="f" d="M4 4h16v10l-6 6H4z" /><path d="M20 14h-6v6M8 9h8" /></>,
};

/** The component's drawing on its category's colour (globals.css). `down`: it goes grey with the card. */
export function ComponentIcon({ type, down = false }: { type: NodeType | "note"; down?: boolean }) {
  return (
    <svg aria-hidden width="26" height="26" viewBox="0 0 24 24" className="icon" data-type={down ? "down" : type}>
      {DRAWINGS[type]}
    </svg>
  );
}
