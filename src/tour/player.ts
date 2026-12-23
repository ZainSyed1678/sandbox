// Plays the tour's script on the real editor. Everything here is imperative and runs inside one animation frame loop,
// so pausing, jumping and leaving are exact: no timers, no CSS animations to chase.
import type { Viewport } from "@xyflow/react";
import { CATALOG } from "../components/catalog";
import { designStore } from "../store/useDesign";
import { createGuide, type PoseName, type Pt, type Side } from "./guide";
import { createSounds, type SoundName } from "./sounds";
import { applyStep, SPOTS, type Shot, type Step } from "./tour";

interface Box extends Pt { w: number; h: number }
type Target = () => Box | null;
/** The spot the guide's hand goes to on a target, and the side she stands on so that the target stays readable. */
type Reach = (b: Box) => Pt & { side: Side };
interface Beat { ms: number; start?: () => void; frame?: (k: number) => void; end?: () => void }

export interface PlayerParts {
  /** The visible window; narrower than the stage on small screens. */
  frame: HTMLElement;
  /** Holds the editor and the overlay. Slides sideways inside the frame to follow the guide. */
  stage: HTMLElement;
  /** The guide; her hand is at its top left corner. */
  guide: HTMLElement;
  tag: HTMLElement;
  pulse: HTMLElement;
  ring: HTMLElement;
  ghost: HTMLElement;
  line: SVGPathElement;
  routes: SVGGElement;
  dot: SVGCircleElement;
}

export interface PlayerEvents {
  onMoment: (index: number) => void;
  onPlaying: (playing: boolean) => void;
  /** 0..1 through the current moment. */
  onProgress: (index: number, k: number) => void;
  /** Cards the traced request has reached. */
  onReached: (ids: string[]) => void;
  setViewport: (v: Viewport) => void;
  getViewport: () => Viewport;
}

const CARD = { w: 160, h: 120 };
/** About 270 words a minute, plus a moment to find the caption. Anyone slower can pause. */
const readMs = (text: string) => 600 + text.split(/\s+/).length * 220;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** Cubic ease in and out, leaning early: a hand sets off quickly and settles on its target. */
const glide = (k: number) => {
  const t = k ** 0.8;
  return t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
};
const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

export function createPlayer(parts: PlayerParts, shots: Shot[], events: PlayerEvents, reduced: boolean) {
  const { frame, stage, guide: figure, tag, pulse, ring, ghost, line, routes, dot } = parts;
  const guide = createGuide(figure, tag);
  const sounds = createSounds();
  let index = 0;
  let playing = false;
  /** The pad shows a moment's end state, not a moment in progress. */
  let settled = false;
  let raf = 0;
  let lastTime = 0;
  let queue: Step[] = [];
  let beats: Beat[] = [];
  let elapsed = 0; // in the current beat
  let spent = 0; // in the current moment
  let at: Pt = { x: 0, y: 0 };
  let pan = 0;
  let ringed: Target | null = null;
  /** Kinds of step already shown: the first of each is played slowly, repeats quickly. */
  let shown = new Set<string>();
  let traced: { source: SVGPathElement; copy: SVGPathElement; k: number }[] = [];

  // ---- finding things on the page (all boxes are relative to the stage) ----
  const origin = () => stage.getBoundingClientRect();
  const boxOf = (el: Element | null | undefined): Box | null => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const o = origin();
    return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height };
  };
  const $ = (selector: string) => stage.querySelector(selector);
  const pad = () => $(".pad")!;
  const palette = () => $('nav[aria-label="Components"]')!;
  const panel = () => $('aside[aria-label="Inspector"]')!;
  const byText = (root: Element, selector: string, text: string) =>
    [...root.querySelectorAll(selector)].find((el) => el.textContent?.trim() === text) ?? null;
  const part = (type: keyof typeof CATALOG) => palette().querySelector(`button[aria-label="Add ${CATALOG[type].label}"]`);
  const card = (id: string) => $(`.react-flow__node[data-id="${id}"] .card`);
  const handle = (id: string, kind: "source" | "target") => $(`.react-flow__node[data-id="${id}"] .react-flow__handle.${kind}`);
  const edgePath = (id: string) => $(`.react-flow__edge[data-id="${id}"] .react-flow__edge-path`) as SVGPathElement | null;
  const field = (name: string) => {
    const label = byText(panel(), "label", name) as HTMLLabelElement | null;
    return label && document.getElementById(label.htmlFor);
  };
  const alongEdge = (path: SVGPathElement, k: number): Pt => {
    const p = path.getPointAtLength(path.getTotalLength() * k).matrixTransform(path.getScreenCTM()!);
    const o = origin();
    return { x: p.x - o.left, y: p.y - o.top };
  };
  const dropSpot = (p: Pt): Box => {
    const v = events.getViewport();
    const b = boxOf(pad())!;
    return { x: b.x + v.x + p.x * v.zoom, y: b.y + v.y + p.y * v.zoom, w: CARD.w * v.zoom, h: CARD.h * v.zoom };
  };

  // ---- where the guide puts her hand, and which side of it she stands ----
  /** A palette row: from the pad, past the end of its name. */
  const besideRow: Reach = (b) => ({ x: b.x + b.w - 12, y: b.y + b.h / 2, side: "right" });
  /** A card: in the gap to its right, or to its left when that would put her over the panel. */
  const besideCard: Reach = (b) => {
    const p = boxOf(pad())!;
    const edge = p.x + p.w / 2 + Math.min(p.w, frame.clientWidth) / 2; // a narrow screen shows the middle of the pad
    const right = b.x + b.w + 105 < edge;
    return { x: right ? b.x + b.w - 6 : b.x + 6, y: b.y + b.h * 0.6, side: right ? "right" : "left" };
  };
  const heldCard: Reach = (b) => ({ x: b.x + b.w - 6, y: b.y + b.h * 0.6, side: "right" });
  /** Connections and the slider: from below. */
  const below: Reach = (b) => ({ ...centre(b), side: "right" });
  /** Terminals: from below and behind the line, so the card it's drawn to stays clear. */
  const behindLine: Reach = (b) => ({ ...centre(b), side: "left" });
  /** Fields: from below, between their names and their boxes. */
  const underField: Reach = (b) => ({ x: b.x + 8, y: b.y + b.h - 4, side: "left" });
  /** Things at the panel's left edge: from the pad, or past their words when a narrow screen shows the panel alone. */
  const besidePanel: Reach = (b) => {
    const y = b.y + b.h / 2;
    return frame.clientWidth < stage.offsetWidth ? { x: b.x + Math.min(b.w, 130), y, side: "right" } : { x: b.x - 2, y, side: "left" };
  };
  /** The failure buttons: from below, on the empty side. */
  const pastButton: Reach = (b) => ({ x: b.x + b.w - 8, y: b.y + b.h - 4, side: "right" });
  const underResult: Reach = (b) => ({ x: b.x + 16, y: b.y + b.h - 2, side: "left" });
  /** A clear corner of the pad, for watching and waving. On a narrow screen, the corner of what shows of it. */
  const stand = (): Pt => {
    const p = boxOf(pad())!;
    at = centre(p);
    return { x: Math.max(p.x + 115, wantedPan() + 70), y: p.y + p.h - 16 };
  };

  // ---- drawing the overlay ----
  const placeHand = (p: Pt) => {
    at = { x: p.x, y: p.y };
    guide.place(p);
  };
  const show = (on: boolean) => (figure.style.opacity = on ? "1" : "0");
  const say = (text: string) => {
    tag.textContent = text;
    tag.hidden = text === "";
  };
  const press = (sound: SoundName) => {
    sounds.play(sound);
    guide.press();
    pulse.style.transform = `translate(${at.x}px, ${at.y}px)`;
    pulse.firstElementChild!.animate(
      [{ transform: "scale(.3)", opacity: 1 }, { transform: "scale(1)", opacity: 0 }],
      { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" },
    );
  };
  const drawRing = () => {
    const b = ringed?.();
    ring.hidden = !b;
    if (!b) return;
    ring.style.transform = `translate(${b.x - 5}px, ${b.y - 5}px)`;
    ring.style.width = `${b.w + 10}px`;
    ring.style.height = `${b.h + 10}px`;
  };
  const drawRoutes = () => {
    const o = origin();
    for (const t of traced) {
      if (!t.source.isConnected) continue;
      const m = t.source.getScreenCTM()!;
      const length = t.source.getTotalLength();
      t.copy.setAttribute("d", t.source.getAttribute("d")!);
      t.copy.setAttribute("transform", `matrix(${m.a} 0 0 ${m.d} ${m.e - o.left} ${m.f - o.top})`);
      t.copy.style.strokeWidth = String(3.5 / m.a);
      t.copy.style.strokeDasharray = `${length * t.k} ${length}`;
    }
    const head = traced.at(-1);
    dot.setAttribute("visibility", head?.source.isConnected ? "visible" : "hidden");
    if (!head?.source.isConnected) return;
    const p = alongEdge(head.source, head.k);
    dot.setAttribute("cx", String(p.x));
    dot.setAttribute("cy", String(p.y));
  };
  const addRoute = (id: string, k: number) => {
    const source = edgePath(id);
    if (!source) return;
    const copy = document.createElementNS("http://www.w3.org/2000/svg", "path");
    routes.append(copy);
    traced.push({ source, copy, k });
  };
  const clearOverlay = () => {
    ringed = null;
    ghost.hidden = true;
    line.setAttribute("d", "");
    traced = [];
    routes.replaceChildren();
    say("");
    events.onReached([]);
  };

  /** On a narrow screen the stage is wider than its window: show the column the guide's hand is in. */
  const wantedPan = (): number => {
    const room = stage.offsetWidth - frame.clientWidth;
    if (room <= 0) return 0;
    const b = boxOf(pad())!;
    if (at.y < b.y) return clamp(at.x - frame.clientWidth / 2, 0, room); // in the top bar
    if (at.x < b.x) return 0;
    if (at.x > b.x + b.w) return room;
    return clamp(b.x + b.w / 2 - frame.clientWidth / 2, 0, room);
  };

  /** The view that fits these cards, with room for their brackets and worked sums. */
  const viewOf = (ids: string[]): Viewport => {
    const { width: full, height: tall } = pad().getBoundingClientRect();
    const { after } = shots[index]!;
    const top = after.nodes.some((n) => n.type === "sql" && n.primaryKilled) ? 56 : 0; // the failure banner's strip
    const height = tall - top - 48; // the legend's strip
    const spots = ids.map((id) => after.positions[id] ?? SPOTS[id]!);
    const x0 = Math.min(...spots.map((p) => p.x)) - 30;
    const x1 = Math.max(...spots.map((p) => p.x)) + CARD.w + 30;
    const y0 = Math.min(...spots.map((p) => p.y)) - 44;
    const y1 = Math.max(...spots.map((p) => p.y)) + CARD.h + 52;
    const zoom = clamp(Math.min(Math.min(full, frame.clientWidth) / (x1 - x0), height / (y1 - y0)), 0.4, 1);
    return { zoom, x: full / 2 - ((x0 + x1) / 2) * zoom, y: top + height / 2 - ((y0 + y1) / 2) * zoom };
  };

  // ---- steps as beats ----
  const wait = (ms: number, start?: () => void): Beat => (start ? { ms, start } : { ms });

  /** The palette and the panel scroll on short screens: bring the target into sight on the way there. */
  const scrollFor = (target: Target) => {
    const b = target();
    if (!b) return null;
    for (const el of [palette(), panel()]) {
      const s = boxOf(el)!;
      if (b.x < s.x || b.x >= s.x + s.w || b.y < boxOf(pad())!.y) continue; // the last: in the top bar
      const below = b.y + b.h + 24 - (s.y + s.h);
      const above = b.y - 24 - s.y;
      const by = below > 0 ? below : above < 0 ? above : 0;
      return by ? { el, from: el.scrollTop, to: el.scrollTop + by } : null;
    }
    return null;
  };

  /** `touch` is the sound of her hand arriving (null: it only points), `travel` the sound of the way there. */
  const moveTo = (target: Target, reach: Reach, pose: PoseName, ms: number, touch: SoundName | null = "click", travel: SoundName = "whoosh"): Beat => {
    let from = at;
    let scroll: ReturnType<typeof scrollFor> = null;
    return {
      ms,
      start() {
        from = at;
        scroll = scrollFor(target);
        show(true);
        const b = target();
        if (!b) return;
        const to = reach(b);
        const far = Math.hypot(to.x - from.x, to.y - from.y);
        if (travel !== "whoosh") sounds.play(travel, { ms });
        else if (far > 12) sounds.play(travel, { ms, gain: clamp(far / 600, 0.25, 1) }); // a short hop is quieter
      },
      frame(k) {
        if (scroll) scroll.el.scrollTop = mix(scroll.from, scroll.to, Math.min(1, k * 1.6));
        const b = target(); // measured every frame, so a scrolling or panning target is still hit
        if (!b) return;
        const to = reach(b);
        const e = glide(k);
        guide.pose(pose, to.side);
        placeHand({ x: mix(from.x, to.x, e), y: mix(from.y, to.y, e) });
      },
      end() {
        if (touch) press(touch);
      },
    };
  };

  /** Walk to the corner she watches and waves from. */
  const toCorner = (pose: PoseName) => moveTo(() => ({ ...stand(), w: 0, h: 0 }), (b) => ({ x: b.x, y: b.y, side: "left" }), pose, 500, null);

  const thumb = (users: number): Target => () => {
    const b = boxOf($("#users-slider"));
    return b && { x: b.x + 8 + (b.w - 16) * ((Math.log10(users) - 2) / 5), y: b.y + b.h / 2, w: 0, h: 0 };
  };

  /** What a step leaves her touching, and how. Null when it's gone afterwards, like the button back to the overview. */
  function lastTouch(step: Step): { target: Target; reach: Reach; pose: PoseName } | null {
    switch (step.do) {
      case "point": {
        const what = step.at;
        if ("palette" in what) return { target: () => boxOf(byText(palette(), "h2", what.palette)?.parentElement), reach: besideRow, pose: "present" };
        if ("node" in what) return { target: () => boxOf(card(what.node)), reach: besideCard, pose: "point" };
        if ("heading" in what) return { target: () => boxOf(byText(panel(), "h3", what.heading)), reach: besidePanel, pose: "point" };
        return { target: () => boxOf($('header [aria-label="Result"]')), reach: underResult, pose: "reach" };
      }
      case "add":
        return { target: () => boxOf(card(step.id)), reach: besideCard, pose: "present" };
      case "move":
        return { target: () => boxOf(card(step.id)), reach: heldCard, pose: "haul" };
      case "connect":
        return { target: () => boxOf(handle(step.to, "target")), reach: behindLine, pose: "draw" };
      case "open": {
        if (!step.id.includes("->")) return { target: () => boxOf(card(step.id)), reach: besideCard, pose: "poke" };
        const target: Target = () => {
          const path = edgePath(step.id);
          return path && { ...alongEdge(path, 0.5), w: 0, h: 0 };
        };
        return { target, reach: below, pose: "pinch" };
      }
      case "set":
        return { target: () => boxOf(field(step.field)), reach: underField, pose: typeof step.value === "number" ? "write" : "pick" };
      case "users":
        return { target: thumb(step.to), reach: below, pose: "push" };
      case "killPrimary":
        return { target: () => boxOf(byText(panel(), "button", step.down ? "Restore primary" : "Kill primary")), reach: pastButton, pose: step.down ? "slam" : "mend" };
      case "trace":
      case "wave":
        return { target: () => ({ ...stand(), w: 0, h: 0 }), reach: (b) => ({ x: b.x, y: b.y, side: "left" }), pose: step.do === "wave" ? "wave" : "watch" };
      case "overview":
        return null;
    }
  }

  function beatsFor(step: Step): Beat[] {
    const quick = shown.has(step.do);
    shown.add(step.do);
    const pace = (slow: number, fast: number) => (quick ? fast : slow);
    const run = () => applyStep(designStore, step);
    const go = (target: Target, reach: Reach, pose: PoseName, touch?: SoundName | null) => moveTo(target, reach, pose, pace(650, 400), touch);
    const rest = wait(pace(220, 90), () => {
      ringed = null;
      say("");
    });

    switch (step.do) {
      case "point": {
        const { target, reach, pose } = lastTouch(step)!;
        return [go(target, reach, pose, null), wait(700, () => {
          ringed = target;
          sounds.play("click");
        })];
      }

      case "add": {
        // She holds the part by its right end, and lets go with it in the middle of its spot.
        const held: Reach = (b) => ({ x: b.x + b.w / 2 + ghost.offsetWidth / 2 - 6, y: b.y + b.h / 2, side: "right" });
        const drag = moveTo(() => dropSpot(SPOTS[step.id]!), held, "carry", pace(950, 520), "drop", "stone");
        const follow = () => (ghost.style.transform = `translate(${at.x + 6 - ghost.offsetWidth}px, ${at.y - 18}px)`);
        return [
          go(() => boxOf(part(step.type)), besideRow, "carry"),
          wait(pace(280, 60), () => {
            say("Drag");
            ghost.replaceChildren(...[...(part(step.type)?.childNodes ?? [])].map((n) => n.cloneNode(true)));
            ghost.hidden = false;
            follow();
          }),
          {
            ...drag,
            frame(k) {
              drag.frame!(k);
              follow();
            },
            end() {
              drag.end!();
              ghost.hidden = true;
              run();
            },
          },
          rest,
          // Dropped at the edge of the pad: step round, off the panel and back into sight.
          ...(besideCard(dropSpot(SPOTS[step.id]!)).side === "left" ? [go(() => boxOf(card(step.id)), besideCard, "present", null)] : []),
        ];
      }

      case "move": {
        const target: Target = () => boxOf(card(step.id));
        let from: Pt = step.to;
        return [
          go(target, heldCard, "haul"),
          {
            ms: 750,
            start() {
              say("Drag");
              from = designStore.getState().positions[step.id]!;
              sounds.play("stone", { ms: 750 });
            },
            frame(k) {
              const e = glide(k);
              const to = { x: mix(from.x, step.to.x, e), y: mix(from.y, step.to.y, e) };
              const snapped = { x: Math.round(to.x / 20) * 20, y: Math.round(to.y / 20) * 20 }; // as a real drag does
              const now = designStore.getState().positions[step.id]!;
              if (snapped.x !== now.x || snapped.y !== now.y) designStore.getState().moveNode(step.id, snapped);
              placeHand(heldCard(dropSpot(to)));
            },
            end() {
              sounds.play("drop");
              run();
            },
          },
          rest,
        ];
      }

      case "connect": {
        const out: Target = () => boxOf(handle(step.from, "source"));
        const draw = moveTo(() => boxOf(handle(step.to, "target")), behindLine, "draw", pace(900, 450), "join", "pen");
        return [
          go(out, behindLine, "draw"),
          {
            ...draw,
            start() {
              draw.start!();
              say("Connect");
            },
            frame(k) {
              draw.frame!(k);
              const b = out();
              if (b) line.setAttribute("d", `M${centre(b).x},${centre(b).y}L${at.x},${at.y}`);
            },
            end() {
              draw.end!();
              line.setAttribute("d", "");
              run();
            },
          },
          rest,
        ];
      }

      case "open": {
        const { target, reach, pose } = lastTouch(step)!;
        return [
          go(target, reach, pose),
          wait(pace(450, 160), () => {
            say("Click");
            run();
          }),
          rest,
        ];
      }

      case "overview": {
        if (!designStore.getState().selected) return [];
        return [go(() => boxOf([...panel().querySelectorAll("button")].find((b) => b.textContent?.includes("Overview"))), besidePanel, "dismiss"), wait(80, run), rest];
      }

      case "set": {
        const { target, reach, pose } = lastTouch(step)!;
        if (typeof step.value !== "number") {
          return [
            go(target, reach, pose),
            wait(pace(700, 320), () => {
              ringed = target;
              say(step.shown ?? "Tick");
              run();
            }),
            rest,
          ];
        }
        // Typed a character at a time; "0" and "0." aren't values yet.
        const text = String(step.value);
        const keys = [...text].map((_, i) =>
          wait(pace(190, 110), () => {
            const value = Number(text.slice(0, i + 1));
            if (value > 0) applyStep(designStore, { ...step, value });
            sounds.play("key");
          }),
        );
        return [
          go(target, reach, pose),
          wait(pace(450, 120), () => {
            ringed = target;
            say(`Type ${text}`);
          }),
          ...keys,
          wait(pace(500, 240)),
          rest,
        ];
      }

      case "users": {
        const from = designStore.getState().settings.totalUsers;
        let notch = 0;
        return [
          go(thumb(from), below, "push"),
          {
            ms: 1700,
            start: () => say("Drag"),
            frame(k) {
              const users = 10 ** mix(Math.log10(from), Math.log10(step.to), glide(k));
              const unit = 10 ** (Math.floor(Math.log10(users)) - 1); // round numbers, as the slider gives
              designStore.getState().setUsers(Math.round(users / unit) * unit);
              const b = thumb(users)();
              if (b) placeHand(b);
              const passed = Math.floor(glide(k) * 16);
              if (passed === notch) return;
              notch = passed;
              sounds.play("key", { pitch: 0.7 + passed / 20 }); // the higher, the more users
            },
            end: run,
          },
          rest,
        ];
      }

      case "killPrimary": {
        const target: Target = () => boxOf(byText(panel(), "button", step.down ? "Kill primary" : "Restore primary"));
        return [
          go(target, pastButton, step.down ? "slam" : "mend"),
          wait(pace(600, 250), () => {
            say("Click");
            run();
            sounds.play(step.down ? "down" : "up");
          }),
          rest,
        ];
      }

      case "trace": {
        const reached = [step.edges[0]!.split("->")[0]!];
        const hop = () => {
          sounds.play("hop", { pitch: 1 + (reached.length - 1) / 8 }); // a step higher at each card
          events.onReached([...reached]);
        };
        return [
          toCorner("watch"),
          wait(120, hop),
          ...step.edges.map((id): Beat => ({
            ms: 750,
            start: () => addRoute(id, 0),
            frame(k) {
              const head = traced.at(-1);
              if (!head) return;
              head.k = 1 - (1 - k) ** 2;
              guide.aim(alongEdge(head.source, head.k));
              if (frame.clientWidth >= stage.offsetWidth) return;
              // Too narrow for the whole design: the camera rides along with the request.
              const v = events.getViewport();
              events.setViewport({ ...v, x: v.x + (centre(boxOf(pad())!).x - alongEdge(head.source, head.k).x) * 0.12 });
            },
            end() {
              reached.push(id.split("->")[1]!);
              hop();
            },
          })),
          wait(600),
        ];
      }

      case "wave":
        return [toCorner("wave"), wait(1800, () => sounds.play("hello"))];
    }
  }

  // ---- moments ----
  const load = (state: Shot["before"]) => designStore.setState({ ...state, notes: [], readOnly: false, problem: null });

  /** Play a moment from its first step; the pad already shows its start. */
  function begin(i: number) {
    index = i;
    settled = false;
    elapsed = 0;
    spent = 0;
    clearOverlay();
    const { look, steps } = shots[i]!;
    const from = events.getViewport();
    const to = viewOf(look);
    queue = [...steps];
    beats = [{
      ms: 520,
      frame(k) {
        const e = glide(k);
        events.setViewport({ x: mix(from.x, to.x, e), y: mix(from.y, to.y, e), zoom: mix(from.zoom, to.zoom, e) });
      },
    }];
    events.onMoment(i);
  }

  /** Show a moment's end state at once: for jumps while paused, and for every moment when motion is reduced. */
  function settle(i: number) {
    index = i;
    settled = true;
    elapsed = 0;
    spent = 0;
    clearOverlay();
    const { look, steps, after } = shots[i]!;
    load(after);
    events.setViewport(viewOf(look));
    show(false);
    queue = [];
    beats = [];
    // On a narrow screen, show the panel when the moment is about a setting, else the pad.
    const inPanel = steps.some((s) => s.do === "set" || s.do === "overview");
    at = { x: inPanel ? stage.offsetWidth - 180 : stage.offsetWidth / 2 - 90, y: 300 };
    const trace = steps.find((s) => s.do === "trace");
    if (trace) {
      // React Flow needs a few frames to draw the connections a route runs along.
      const draw = (tries: number) => {
        if (index !== i || !settled) return;
        if (!trace.edges.every(edgePath)) return void (tries && requestAnimationFrame(() => draw(tries - 1)));
        for (const id of trace.edges) addRoute(id, 1);
        events.onReached(trace.edges.flatMap((id) => id.split("->")));
      };
      requestAnimationFrame(() => draw(30));
    }
    const last = steps.at(-1);
    const touch = last && lastTouch(last);
    // The editor needs a few frames to draw what she points at.
    const pointAt = (tries: number) => {
      if (index !== i || !settled || !touch) return;
      const b = touch.target();
      if (!b || tries > 27) return void (tries && requestAnimationFrame(() => pointAt(tries - 1)));
      const scroll = scrollFor(touch.target);
      if (scroll) scroll.el.scrollTop = scroll.to;
      const { side, ...p } = touch.reach(touch.target() ?? b);
      guide.pose(touch.pose, side);
      if (last.do === "trace") guide.place(p); // keep the pad in view
      else placeHand(p);
      guide.snap();
      show(true);
    };
    pointAt(30);
    events.onMoment(i);
    events.onProgress(i, 1);
  }

  function jump(to: number) {
    const i = clamp(to, 0, shots.length - 1);
    sounds.cut();
    if (reduced || !playing) return settle(i);
    shown = new Set(shots.slice(0, i).flatMap((s) => s.steps.map((x) => x.do)));
    load(shots[i]!.before);
    guide.pose("wave", "left");
    placeHand({ x: stage.offsetWidth / 2 - 90, y: stage.offsetHeight / 2 });
    guide.snap();
    show(true);
    begin(i);
  }

  function advance(dt: number) {
    spent += dt;
    elapsed += dt;
    for (;;) {
      const beat = beats[0];
      if (beat) {
        if (elapsed < beat.ms) return beat.frame?.(elapsed / beat.ms);
        elapsed -= beat.ms;
        beat.frame?.(1);
        beat.end?.();
        beats.shift();
        beats[0]?.start?.();
        continue;
      }
      const step = queue.shift();
      if (step) {
        beats = beatsFor(step);
        beats[0]?.start?.();
        return; // one frame at least between steps, so the editor has drawn what the next one needs
      } else if (spent >= readMs(shots[index]!.text)) {
        if (index === shots.length - 1) return setPlaying(false);
        return reduced ? settle(index + 1) : begin(index + 1);
      } else {
        elapsed = 0;
        return; // everything is done; the caption is still being read
      }
    }
  }

  function tick(time: number) {
    raf = requestAnimationFrame(tick);
    const dt = lastTime ? Math.min(time - lastTime, 100) : 0;
    lastTime = time;
    if (playing) {
      advance(dt);
      if (!settled) guide.update(dt);
      if (playing && !settled) {
        const { steps, text } = shots[index]!;
        const done = steps.length ? (steps.length - queue.length - (beats.length ? 1 : 0)) / steps.length : 1;
        events.onProgress(index, Math.min(Math.max(done, 0), spent / readMs(text)));
      }
    }
    drawRing();
    drawRoutes();
    pan = mix(pan, wantedPan(), reduced || settled ? 1 : 1 - Math.exp(-dt / 140));
    stage.style.transform = pan ? `translateX(${-pan}px)` : "";
  }

  function setPlaying(on: boolean) {
    if (on === playing) return;
    playing = on;
    sounds.run(on);
    events.onPlaying(on);
    if (!on) return;
    if (index === shots.length - 1) jump(0); // Replay
    else if (settled) jump(index);
  }

  const resized = new ResizeObserver(() => events.setViewport(viewOf(shots[index]!.look)));
  return {
    start(autoplay: boolean) {
      playing = autoplay;
      sounds.run(autoplay);
      events.onPlaying(autoplay);
      jump(0);
      resized.observe(frame);
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      resized.disconnect();
      sounds.close();
    },
    toggle: () => setPlaying(!playing),
    jump,
    step: (by: number) => jump(index + by),
  };
}
export type Player = ReturnType<typeof createPlayer>;
