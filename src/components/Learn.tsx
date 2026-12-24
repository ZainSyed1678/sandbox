"use client";

import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { useEffect, useMemo, useState } from "react";
import { LESSONS } from "../learn";
import { lessonFromHash, padAt, situation, type Lesson } from "../learn/lessons";
import { parseDocument } from "../store/document";
import { sendToSandbox } from "../store/handoff";
import { addLessons, clearLessons, countText, finishLesson, readLessons } from "../store/lessonProgress";
import { account } from "../store/useAccount";
import { designStore } from "../store/useDesign";
import { Highlighted } from "./ComponentNode";
import { Canvas } from "./Editor";
import { ThemeToggle } from "./ThemeToggle";

const secondary = "h-[30px] rounded-sheet border border-pencil bg-sheet px-3 text-[13px] font-semibold text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-50";
const primary = "h-[30px] rounded-sheet bg-pen px-3 text-[13px] font-semibold text-on-pen hover:bg-pen-deep disabled:cursor-not-allowed disabled:opacity-50";

const LESSON_IDS = LESSONS.map((l) => l.id);

/** D29f: lessons on the left, the read-only pad in the middle, the walkthrough on the right. */
export function Learn() {
  return (
    <ReactFlowProvider>
      <LearnPage />
    </ReactFlowProvider>
  );
}

function LearnPage() {
  const [lesson, setLesson] = useState<Lesson>(LESSONS[0]!);
  const [index, setIndex] = useState(0);
  const [refused, setRefused] = useState(false);
  const [progress, setProgress] = useState<{ finished: string[]; saved: boolean }>({ finished: [], saved: true });
  const { fitView, setViewport } = useReactFlow();

  // The open lesson lives in the URL fragment, so it can be linked and survives a reload (D29f).
  useEffect(() => {
    const follow = () => {
      setLesson(lessonFromHash(window.location.hash, LESSONS));
      setIndex(0);
      setRefused(false);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  const pad = useMemo(() => padAt(lesson, index), [lesson, index]);

  // The pad follows the stop: its users, its kills, the lesson's layout, read-only.
  useEffect(() => {
    if (!pad.ok) return;
    designStore.getState().load(pad.doc);
    designStore.getState().select(null);
  }, [pad]);

  // A new lesson: its saved view, or everything in sight once React Flow has measured the cards.
  useEffect(() => {
    const doc = parseDocument(JSON.stringify(lesson.document));
    const viewport = doc.ok ? doc.doc.layout.viewport : null;
    if (viewport) void setViewport(viewport);
    else {
      const t = setTimeout(() => void fitView({ padding: "8%", maxZoom: 1 }), 50);
      return () => clearTimeout(t);
    }
  }, [lesson, fitView, setViewport]);

  const apps = !!lesson.source; // D41c: the list shows the open lesson's group
  const group = LESSONS.filter((l) => !!l.source === apps);
  const stop = lesson.stops[index]!;
  const last = index === lesson.stops.length - 1;

  // D42f: opening the last stop finishes the lesson. Storage is only there in the browser, so it is read after the first paint.
  useEffect(() => setProgress({ finished: readLessons(() => localStorage, LESSON_IDS), saved: true }), []);
  useEffect(() => {
    if (last && pad.ok) setProgress((p) => finishLesson(() => localStorage, lesson.id, p.finished, LESSON_IDS));
  }, [last, pad, lesson]);
  // D42f: progress follows the account. This page only shows lessons; scenarios are merged when the sandbox opens.
  useEffect(() => {
    account.follow({
      read: () => ({ scenario: [], lesson: readLessons(() => localStorage, LESSON_IDS) }),
      add: ({ lesson }) => setProgress((p) => addLessons(() => localStorage, lesson, p.finished, LESSON_IDS)),
      clear: () => void clearLessons(() => localStorage),
    });
    void account.load();
    return () => account.follow(null);
  }, []);
  useEffect(() => void account.sync(), [progress.finished]);
  const highlighted = useMemo(() => new Set(stop.highlight), [stop]);

  const openInSandbox = () => {
    const parsed = parseDocument(JSON.stringify(lesson.document));
    if (!parsed.ok) return;
    if (sendToSandbox(() => sessionStorage, { ...parsed.doc, layout: { ...parsed.doc.layout, readOnly: false } })) window.location.href = "/";
    else setRefused(true);
  };

  return (
    <div className="grid h-screen grid-rows-[60px_1fr]">
      <header className="title-block flex items-center gap-4 border-b border-rule bg-pad-raised px-5">
        <h1 className="whitespace-nowrap text-[16px] font-bold leading-5">Learn classic architectures</h1>
        <a href="/" className="whitespace-nowrap text-[13px] font-semibold text-pen underline-offset-2 hover:underline">Back to the sandbox</a>
        <div className="ml-auto"><ThemeToggle /></div>
      </header>
      <main className="grid min-h-0 grid-cols-[240px_1fr_360px]">
        <nav aria-label="Lessons" className="overflow-auto border-r border-rule bg-pad-raised p-4">
          <div role="group" aria-label="Kind of lesson" className="mb-3 flex gap-0.5 rounded-sheet border border-pencil bg-sheet p-0.5">
            {[false, true].map((a) => (
              <button key={String(a)} type="button" aria-pressed={apps === a} onClick={() => a !== apps && (window.location.hash = LESSONS.find((l) => !!l.source === a)!.id)} className={`h-[28px] flex-1 whitespace-nowrap rounded-[2px] text-[13px] font-semibold ${apps === a ? "bg-pen text-on-pen" : "hover:bg-pen-soft"}`}>
                {a ? "Popular apps" : "Basics"}
              </button>
            ))}
          </div>
          {apps && <p className="mb-3 text-[12px] leading-4 text-pencil">Small teaching models, based on what each company has published. The sizes, numbers and prices are ours, not theirs.</p>}
          <p className="mb-2 text-[12px] leading-4 text-pencil" role="status">{countText(progress.finished, group.map((l) => l.id))}</p>
          {!progress.saved && <p className="mb-2 text-[12px] leading-4" role="alert">This browser refused to save your progress (storage is full or turned off).</p>}
          <ul className="flex flex-col gap-1">
            {group.map((l) => (
              <li key={l.id}>
                <a
                  href={`#${l.id}`}
                  aria-current={l.id === lesson.id ? "true" : undefined}
                  className={`block rounded-sheet border px-3 py-2 ${l.id === lesson.id ? "border-pen bg-sheet" : "border-transparent hover:border-rule"}`}
                >
                  <span className="flex justify-between gap-2 font-semibold">
                    {l.title}
                    {progress.finished.includes(l.id) && <span className="text-pen"><span aria-hidden>✓</span><span className="sr-only">, finished</span></span>}
                  </span>
                  <span className="block text-[12px] leading-4 text-pencil">{l.summary}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <Highlighted.Provider value={highlighted}>
          <Canvas lesson />
        </Highlighted.Provider>
        <aside aria-label="Walkthrough" className="flex flex-col overflow-auto border-l border-rule bg-pad-raised p-5">
          <h2 className="text-[20px] font-semibold leading-7">{lesson.title}</h2>
          <p className="mb-4 text-[13px] text-pencil">{lesson.summary}</p>
          <h3 className="font-semibold">
            <span className="text-pencil">Stop {index + 1} of {lesson.stops.length}: </span>
            {stop.title}
          </h3>
          {pad.ok ? (
            <>
              <p className="mt-1 font-figures text-[12px] leading-4 text-pencil">{situation(pad.doc.model)}</p>
              <p className="mt-3" aria-live="polite">{pad.text}</p>
              {stop.highlight.length > 0 && (
                <p className="mt-3 text-[13px] text-pencil">
                  Look at <span className="font-figures text-ink">{stop.highlight.join(", ")}</span>, outlined on the pad.
                </p>
              )}
            </>
          ) : (
            <p className="mt-3" role="alert">{pad.problem}</p>
          )}
          <div className="mt-5 flex gap-2">
            <button type="button" className={secondary} disabled={index === 0} onClick={() => setIndex(index - 1)}>Back</button>
            <button type="button" className={primary} disabled={last} onClick={() => setIndex(index + 1)}>Next</button>
          </div>
          {lesson.source && (
            <p className="mt-5 text-[12px] leading-4 text-pencil">
              Based on: <a href={lesson.source.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-pen underline-offset-2 hover:underline">{lesson.source.label}</a>
            </p>
          )}
          <div className="mt-auto border-t border-rule pt-4">
            <button type="button" className={secondary} onClick={openInSandbox}>Open in the sandbox</button>
            <p className="mt-2 text-[12px] leading-4 text-pencil">An editable copy of this design, at its own user count.</p>
            {refused && (
              <p className="mt-2 text-[13px]" role="alert">This browser refused to hand the design over (storage is turned off), so the sandbox can't open it.</p>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
