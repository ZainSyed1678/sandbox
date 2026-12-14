// The tour's guide: a paper puppet that stands in for the pointer. Her hand is the hotspot, so it's the hand that is
// placed, and the body follows from the pose. This module is the geometry and the poses; the drawing is components/Guide.tsx.
// Lengths are in the artwork's own units (one unit = one pixel of the source picture), angles in degrees.

export interface Pt { x: number; y: number }
/** Which side of the target she stands on. The artwork reaches to its left, so "left" is mirrored. */
export type Side = "left" | "right";
export type Hand = "palm" | "index" | "fist" | "pen" | "pole" | "pinch" | "thumb";
export type Eyes = "open" | "shut" | "wink" | "strain";
export type Mouth = "flat" | "smile" | "oh";

interface Pose {
  /** The arm that does the work: 0 is level, positive is up. */
  lead: number;
  /** The other arm. */
  off: number;
  /** Lean of the whole body; positive lifts the working hand. */
  tilt: number;
  hand: Hand;
  eyes: Eyes;
  mouth: Mouth;
  /** A small repeated movement: degrees, and times a second. */
  shake?: { part: "lead" | "tilt"; by: number; hz: number };
  /** Stands on the placed point instead of reaching for it. */
  stands?: true;
}

/** One gesture for each kind of thing on the page. */
export const POSES = {
  /** A palette group. */
  present: { lead: 14, off: -62, tilt: 0, hand: "palm", eyes: "open", mouth: "smile", shake: { part: "lead", by: 4, hz: 0.9 } },
  /** A card, or a heading in the panel. */
  point: { lead: 16, off: -62, tilt: 5, hand: "index", eyes: "open", mouth: "smile" },
  /** The result strip. Her arms are short, so for the top bar she stands on the pad and uses a long pen. */
  reach: { lead: 60, off: -62, tilt: 8, hand: "pole", eyes: "open", mouth: "oh" },
  /** A part, carried from the palette to the pad. */
  carry: { lead: 8, off: 34, tilt: 4, hand: "fist", eyes: "shut", mouth: "smile" },
  /** A card, dragged across the pad. */
  haul: { lead: 4, off: 30, tilt: -12, hand: "fist", eyes: "strain", mouth: "flat" },
  /** A connection being drawn. */
  draw: { lead: 46, off: -55, tilt: 24, hand: "pen", eyes: "open", mouth: "flat" },
  /** A card being clicked. */
  poke: { lead: 16, off: -70, tilt: 5, hand: "index", eyes: "wink", mouth: "smile" },
  /** A connection being clicked: too thin to poke. */
  pinch: { lead: 44, off: -40, tilt: 24, hand: "pinch", eyes: "open", mouth: "oh" },
  /** A number field. */
  write: { lead: 44, off: -60, tilt: 24, hand: "pen", eyes: "open", mouth: "flat", shake: { part: "lead", by: 2.5, hz: 4 } },
  /** A choice or a tick box. */
  pick: { lead: 40, off: 20, tilt: 24, hand: "index", eyes: "shut", mouth: "smile" },
  /** The Users slider. */
  push: { lead: 64, off: 24, tilt: 10, hand: "pole", eyes: "strain", mouth: "oh", shake: { part: "tilt", by: 1.5, hz: 7 } },
  /** Kill primary. */
  slam: { lead: 40, off: 45, tilt: 14, hand: "fist", eyes: "strain", mouth: "oh" },
  /** Restore primary. */
  mend: { lead: 40, off: -62, tilt: 10, hand: "thumb", eyes: "shut", mouth: "smile" },
  /** Back to the overview. */
  dismiss: { lead: 10, off: -62, tilt: 4, hand: "palm", eyes: "shut", mouth: "flat" },
  /** Following a request: her arm is aimed at it every frame. */
  watch: { lead: 20, off: -62, tilt: 0, hand: "index", eyes: "open", mouth: "oh", stands: true },
  /** Hello, and goodbye. */
  wave: { lead: 48, off: -62, tilt: 0, hand: "palm", eyes: "shut", mouth: "smile", shake: { part: "lead", by: 16, hz: 1.6 }, stands: true },
} satisfies Record<string, Pose>;
export type PoseName = keyof typeof POSES;

/** Artwork units to pixels: about 140px from ears to shoes. */
export const SCALE = 0.3;
export const SHOULDER: Pt = { x: 108, y: 328 };
export const OFF_SHOULDER: Pt = { x: 184, y: 328 };
export const FEET: Pt = { x: 146, y: 478 };
export const CROWN: Pt = { x: 150, y: 30 };
/** From the shoulder to the wrist. */
export const ARM = 88;
/** From the wrist to the point of each hand that does the touching. The arm is drawn reaching left. */
export const TIPS: Record<Hand, Pt> = {
  palm: { x: -50, y: -6 },
  index: { x: -55, y: -7 },
  fist: { x: -24, y: 0 },
  pen: { x: -94, y: 34 },
  pole: { x: -330, y: 0 },
  pinch: { x: -46, y: 1 },
  thumb: { x: -32, y: 0 },
};

const turn = (p: Pt, degrees: number): Pt => {
  const a = (degrees * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};

/** Where a hand's touching point is in the artwork, for an arm at this angle. */
export const reachOf = (hand: Pt, lead: number): Pt => {
  const p = turn({ x: hand.x - ARM, y: hand.y }, lead);
  return { x: SHOULDER.x + p.x, y: SHOULDER.y + p.y };
};

/** A point of the artwork, in pixels from `origin`, when the body leans by `tilt` and faces `facing` (1, or -1 mirrored). */
export const fromOrigin = (p: Pt, origin: Pt, tilt: number, facing: number): Pt => {
  const t = turn({ x: p.x - origin.x, y: p.y - origin.y }, tilt);
  return { x: t.x * SCALE * facing, y: t.y * SCALE };
};

const settle = (from: number, to: number, dt: number, ms: number) => from + (to - from) * (1 - Math.exp(-dt / ms));
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Moves the drawing made by components/Guide.tsx. `root` is placed by its top left corner; `tag` is the word she says. */
export function createGuide(root: HTMLElement, tag: HTMLElement) {
  const part = (name: string) => root.querySelector(`[data-part="${name}"]`) as SVGElement;
  const [body, lead, off, head, legs] = ["body", "lead", "off", "head", "legs"].map(part) as [SVGElement, SVGElement, SVGElement, SVGElement, SVGElement];
  const swaps = [...root.querySelectorAll<SVGElement>("[data-hand], [data-eyes], [data-mouth]")];

  let name: PoseName = "wave";
  let pose: Pose = POSES[name];
  let side: Side = "right";
  let aimed: number | null = null;
  let at: Pt = { x: 0, y: 0 };
  let last: Pt = at;
  let time = 0;
  let hit = 0;
  // What is on screen now, on its way to the pose.
  const now = { lead: 0, off: 0, tilt: 0, facing: 1, swing: 0, x: 0, y: 0 };

  const origin = () => (pose.stands ? FEET : reachOf(TIPS[pose.hand], aimed ?? pose.lead));

  const draw = () => {
    const beat = pose.shake ? Math.sin(time * pose.shake.hz * 2 * Math.PI / 1000) * pose.shake.by : 0;
    const breath = Math.sin(time / 520);
    const tilt = now.tilt + clamp(now.swing, -9, 9) + (pose.shake?.part === "tilt" ? beat : 0);
    const push = hit * 22; // the whole body follows the hand in, then settles back
    root.style.transform = `translate(${at.x}px, ${at.y}px)`;
    body.setAttribute("transform", `scale(${now.facing * SCALE} ${SCALE}) rotate(${tilt}) translate(${-now.x - push} ${-now.y})`);
    lead.setAttribute("transform", `translate(${SHOULDER.x + push} ${SHOULDER.y}) rotate(${now.lead + (pose.shake?.part === "lead" ? beat : 0)})`);
    off.setAttribute("transform", `translate(${OFF_SHOULDER.x} ${OFF_SHOULDER.y}) scale(-1 1) rotate(${now.off + breath * 3})`);
    head.setAttribute("transform", `rotate(${clamp(now.lead / 9 + breath - now.swing / 3, -6, 6)} 148 296)`);
    legs.setAttribute("transform", `rotate(${clamp(now.swing * 1.6, -14, 14)} 146 425)`);
    const crown = fromOrigin(CROWN, { x: now.x, y: now.y }, tilt, now.facing);
    tag.style.transform = `translate(${crown.x}px, ${crown.y - 8}px) translate(-50%, -100%)`;
    const blink = pose.eyes === "open" && time % 3300 < 130 ? "shut" : pose.eyes;
    for (const el of swaps) {
      const { hand, eyes, mouth } = el.dataset;
      el.style.display = hand === pose.hand || eyes === blink || mouth === pose.mouth ? "" : "none";
    }
  };

  /** Go some way towards the pose; `Infinity` gets there at once. */
  const update = (dt: number) => {
    const o = origin();
    const speed = dt > 0 && Number.isFinite(dt) ? (at.x - last.x) / dt : 0; // px per ms
    last = at;
    if (Number.isFinite(dt)) time += dt;
    now.lead = settle(now.lead, aimed ?? pose.lead, dt, 70);
    now.off = settle(now.off, pose.off, dt, 110);
    now.tilt = settle(now.tilt, pose.tilt, dt, 90);
    now.facing = settle(now.facing, side === "left" ? -1 : 1, dt, 60);
    now.swing = settle(now.swing, clamp(speed * 14, -9, 9) * (side === "left" ? -1 : 1), dt, 120);
    now.x = settle(now.x, o.x, dt, 70);
    now.y = settle(now.y, o.y, dt, 70);
    hit = settle(hit, 0, dt, 90);
    draw();
  };

  return {
    place(p: Pt) {
      at = { x: p.x, y: p.y };
      root.style.transform = `translate(${p.x}px, ${p.y}px)`;
    },
    pose(next: PoseName, stand: Side) {
      if (next !== name) aimed = null;
      name = next;
      pose = POSES[next];
      side = stand;
    },
    /** Point the working arm at something, from where she stands. */
    aim(p: Pt) {
      const facing = side === "left" ? -1 : 1;
      const s = fromOrigin(SHOULDER, FEET, pose.tilt, facing);
      const dx = (at.x + s.x - p.x) * facing;
      aimed = clamp((Math.atan2(at.y + s.y - p.y, dx) * 180) / Math.PI, -35, 80);
    },
    press() {
      hit = 1;
    },
    update,
    snap: () => {
      last = at;
      hit = 0;
      update(Infinity);
    },
  };
}
