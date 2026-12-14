"use client";

import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { sendToSandbox } from "../store/handoff";
import { createPlayer, type Player, type PlayerParts } from "../tour/player";
import { CHAPTERS, finishedDocument, shots } from "../tour/tour";
import { Highlighted } from "./ComponentNode";
import { Canvas } from "./Editor";
import { Inspector } from "./Inspector";
import { Palette } from "./Palette";
import { TopBar } from "./TopBar";

const SHOTS = shots();
const FIRST = CHAPTERS.map((_, c) => SHOTS.findIndex((s) => s.chapter === c));
const secondary = "h-9 whitespace-nowrap rounded-sheet border border-pencil bg-sheet px-3 text-[13px] font-semibold text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-50";
const primary = "h-9 whitespace-nowrap rounded-sheet border border-pen bg-pen px-3 text-[13px] font-semibold text-white hover:bg-pen-deep";

/** "How it works": the real editor, worked by a scripted pointer, with captions and playback controls underneath. */
export function Tour() {
  return (
    <ReactFlowProvider>
      <TourPage />
    </ReactFlowProvider>
  );
}

function TourPage() {
  const { setViewport, getViewport, viewportInitialized } = useReactFlow();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reached, setReached] = useState<string[]>([]);
  const [refused, setRefused] = useState(false);
  const player = useRef<Player | null>(null);
  const bars = useRef<(HTMLElement | null)[]>([]);

  const frame = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const pulse = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const line = useRef<SVGPathElement>(null);
  const routes = useRef<SVGGElement>(null);
  const dot = useRef<SVGCircleElement>(null);

  useEffect(() => {
    if (!viewportInitialized) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const parts: PlayerParts = {
      frame: frame.current!, stage: stage.current!, pointer: pointer.current!, tag: tag.current!, pulse: pulse.current!,
      ring: ring.current!, ghost: ghost.current!, line: line.current!, routes: routes.current!, dot: dot.current!,
    };
    const p = createPlayer(parts, SHOTS, {
      onMoment: setIndex,
      onPlaying: setPlaying,
      onReached: setReached,
      onProgress: (i, k) => {
        const { chapter } = SHOTS[i]!;
        const done = (i - FIRST[chapter]! + k) / CHAPTERS[chapter]!.moments.length;
        bars.current.forEach((bar, c) => {
          if (bar) bar.style.transform = `scaleX(${c < chapter ? 1 : c > chapter ? 0 : done})`;
        });
      },
      setViewport: (v) => void setViewport(v),
      getViewport,
    }, reduced);
    player.current = p;
    p.start(!reduced); // reduced motion: still pictures, moved on by the reader
    const keys = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const onControl = e.target instanceof Element && e.target.closest("button, a");
      if (e.key === "ArrowRight") p.step(1);
      else if (e.key === "ArrowLeft") p.step(-1);
      else if (e.key === " " && !onControl) p.toggle();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("keydown", keys);
      p.stop();
    };
  }, [viewportInitialized, setViewport, getViewport]);

  const shot = SHOTS[index]!;
  const last = index === SHOTS.length - 1;
  const highlighted = useMemo(() => new Set(reached), [reached]);
  const openInSandbox = () => {
    if (sendToSandbox(() => sessionStorage, finishedDocument(SHOTS))) window.location.href = "/";
    else setRefused(true);
  };

  return (
    <div className="grid h-dvh grid-rows-[minmax(0,1fr)_auto]">
      {/* The editor is a picture here: inert, so nothing in it takes focus. Pressing it pauses, like a video. */}
      <div ref={frame} className="relative overflow-hidden" onClick={() => player.current?.toggle()}>
        <div ref={stage} inert className="absolute inset-y-0 left-0 w-full min-w-[1280px]">
          <div className="grid h-full grid-rows-[60px_minmax(0,1fr)]">
            <TopBar />
            <div className="grid min-h-0 grid-cols-[180px_1fr_360px]">
              <Palette onAdd={() => {}} />
              <Highlighted.Provider value={highlighted}>
                <Canvas tour />
              </Highlighted.Provider>
              <Inspector />
            </div>
          </div>
          <div aria-hidden className="tour-overlay">
            <svg className="absolute inset-0 h-full w-full overflow-visible">
              <g ref={routes} className="tour-route" />
              <circle ref={dot} r="6" className="tour-dot" visibility="hidden" />
              <path ref={line} className="react-flow__connection-path" fill="none" />
            </svg>
            <div ref={ring} hidden className="tour-ring" />
            <div ref={ghost} hidden className="tour-ghost" />
            <div ref={pulse} className="absolute left-0 top-0"><i className="tour-pulse" /></div>
            <div ref={pointer} className="tour-pointer">
              <svg width="24" height="28" viewBox="0 0 24 28"><path d="M2 2v20l5.2-4.8 3.6 8 3.8-1.7-3.5-7.8h7.2z" /></svg>
              <span ref={tag} hidden />
            </div>
          </div>
        </div>
      </div>

      <main className="border-t border-grid-major bg-pad-raised px-5 pb-4 pt-3">
        <h1 className="sr-only">How the System Design Sandbox works</h1>
        <nav aria-label="Chapters" className="grid grid-cols-6 gap-2">
          {CHAPTERS.map((c, i) => (
            <button
              key={c.title}
              type="button"
              aria-current={i === shot.chapter ? "step" : undefined}
              aria-label={c.title}
              onClick={() => player.current?.jump(FIRST[i]!)}
              className="group block min-h-6 py-1 text-left"
            >
              <span className="block h-1 overflow-hidden bg-track">
                <span ref={(el) => { bars.current[i] = el; }} className="block h-full origin-left bg-pen" style={{ transform: "scaleX(0)" }} />
              </span>
              <span className={`mt-1.5 hidden text-[13px] leading-4 group-hover:text-ink md:block ${i === shot.chapter ? "font-semibold text-ink" : "text-pencil"}`}>{c.title}</span>
            </button>
          ))}
        </nav>
        <div className="mt-2 flex flex-col gap-3 md:flex-row md:items-center md:gap-8">
          <div className="min-h-[140px] flex-1 md:min-h-[56px]">
            <p className="text-[13px] leading-5 text-pencil md:hidden">{shot.chapter + 1} of {CHAPTERS.length}: {CHAPTERS[shot.chapter]!.title}</p>
            <p aria-live="polite" className="max-w-[75ch] text-[17px] font-semibold leading-6 text-pretty md:text-[20px] md:leading-7">{shot.text}</p>
            {refused && <p role="alert" className="text-[13px]">This browser refused to hand the design over (storage is turned off), so the sandbox can&apos;t open it.</p>}
          </div>
          <div className="flex flex-none flex-wrap items-center gap-2">
            <button type="button" className={secondary} disabled={index === 0} onClick={() => player.current?.step(-1)}>Back</button>
            <button type="button" className={`${last ? secondary : primary} w-[76px]`} onClick={() => player.current?.toggle()}>
              {playing ? "Pause" : last ? "Replay" : "Play"}
            </button>
            <button type="button" className={secondary} disabled={last} onClick={() => player.current?.step(1)}>Next</button>
            {last ? (
              <button type="button" className={primary} onClick={openInSandbox}>Open this design</button>
            ) : (
              <a href="/" className="px-2 py-2 text-[13px] font-semibold text-pen underline-offset-2 hover:underline">Skip to the sandbox</a>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
