"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { useAnalysis } from "../store/useDesign";
import { useScenario } from "../store/useScenario";
import type { TutorCode } from "../tutor/api";
import { CHECK_BOX_ID, tutorIsSetUp } from "../tutor/botCheck";
import type { Comparison } from "../tutor/facts";
import type { Answer } from "../tutor/graph";
import { starters, type Item } from "../tutor/store";
import { tutorStore, useTutor } from "../tutor/useTutor";
import { Txt } from "./Figures";

const plain = "rounded-sheet border border-pencil bg-sheet px-3 text-[13px] font-semibold text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-50";

/** D34e: what each error means for the student. Results and the review never depend on the tutor. */
const ERRORS: Record<TutorCode, string> = {
  BAD_REQUEST: "The tutor couldn't read that question. Try wording it differently.",
  TOO_LARGE: "That was too much for one question. Clear the chat and try a shorter one.",
  BOT_CHECK_FAILED: "The check that you're a person didn't pass. An ad blocker can cause this. Try again.",
  SESSION_EXPIRED: "The tutor lost track of this visit. Ask again.",
  PERSON_LIMIT: "That's all your questions for today. The limit starts again at midnight UTC. Results and the review still work.",
  QUOTA_USED: "The tutor has used up today's free quota. It comes back at midnight UTC. Results and the review still work.",
  AI_UNAVAILABLE: "The tutor isn't answering right now. Try again in a minute. Results and the review still work.",
  NOT_SET_UP: "The tutor isn't switched on for this site yet.",
  STOPPED: "Stopped.",
};

/** PLACEHOLDERS: planned parts of the tutor, in roadmap order. Remove a row when its milestone ships. */
const LATER = [
  { name: "Offline tutor", what: "A small model of our own that runs in your browser." }, // M37
  { name: "Sources", what: "Answers that link to a short note on each idea." }, // M39
];

/** The model's text: paragraphs and bold only. Anything else it writes shows as typed. */
function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n+/).filter((p) => p.trim()).map((p, i) => (
        <p key={i} className="[&+&]:mt-2">
          {p.replace(/`/g, "").split(/\*\*(.+?)\*\*/).map((part, j) => <Fragment key={j}>{j % 2 ? <strong>{part}</strong> : part}</Fragment>)}
        </p>
      ))}
    </>
  );
}

/** D35c: the engine's own before and after, drawn by code, so a slip in the wording can't hide it. */
function Figures({ comparison }: { comparison: Comparison }) {
  const versions = comparison.columns[0] === "Now"; // D36c: the design now against other ways to build it
  return (
    <table className="mt-3 w-full border-y border-rule text-[13px]">
      <caption className="pb-1 text-left text-[12px] text-pencil">From the engine.{versions ? "" : ` What if: ${comparison.title}`}</caption>
      <thead className={versions ? "text-[12px] text-pencil" : "sr-only"}>
        <tr><th className="text-left font-normal">Figure</th>{comparison.columns.map((c) => <th key={c} className="pl-1 text-right font-normal">{c}</th>)}</tr>
      </thead>
      <tbody>
        {comparison.rows.map((r) => (
          <tr key={r.name}>
            <th scope="row" className="py-0.5 pr-2 text-left font-normal text-pencil">{r.name}</th>
            {r.values.map((v, i) => (
              <td key={i} className={`fig whitespace-nowrap py-0.5 pl-1 text-right ${i === 0 ? "text-pencil" : ""}`}>{i === 0 ? v : <Txt>{`→ ${v}`}</Txt>}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Reply({ answer }: { answer: Answer }) {
  return (
    <>
      {answer.kind === "engine" && <p className="mb-2 text-[13px] text-pencil">The tutor couldn&apos;t word this reliably, so here is what the engine says.</p>}
      <Prose text={answer.text} />
      {answer.comparisons.map((c, i) => <Figures key={i} comparison={c} />)}
    </>
  );
}

/** D36: the tutor's own questions, each with the engine's figures for any other way to build it. */
function Asked({ item }: { item: Item }) {
  return (
    <li className="border-t border-rule py-3">
      <p className="font-semibold">The tutor asks</p>
      {item.asked ? (
        <ol className="mt-1.5 flex flex-col gap-3">
          {item.asked.map((q, i) => (
            <li key={i}>
              <p>{q.text}</p>
              {q.comparison && <Figures comparison={q.comparison} />}
              {q.note && <p className="mt-1.5 text-[12px] leading-4 text-pencil">Not in the numbers: {q.note}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1.5 text-[13px] text-pencil">{item.error ? ERRORS[item.error] : "Choosing questions…"}</p>
      )}
    </li>
  );
}

function Turn({ item }: { item: Item }) {
  if (!item.question) return <Asked item={item} />;
  return (
    <li className="border-t border-rule py-3">
      <p className="font-semibold"><span className="sr-only">You asked: </span>{item.question}</p>
      <div className="mt-1.5">
        {item.answer ? <Reply answer={item.answer} /> : <p className="text-[13px] text-pencil">{item.error ? ERRORS[item.error] : "Checking with the engine…"}</p>}
      </div>
    </li>
  );
}

/** D35f: the Tutor tab. */
export function Tutor() {
  const items = useTutor((s) => s.items);
  const busy = useTutor((s) => s.busy);
  const { model, result } = useAnalysis();
  const comparing = useScenario((s) => Boolean(s.active?.kept));
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const { send, stop, clear, question } = tutorStore.getState();
  const questioned = items.some((i) => i.asked);
  useEffect(() => {
    if (items.length) end.current?.scrollIntoView({ block: "end" });
  }, [items]);

  // The pad is showing a scenario's solution, which must not reach the model (D35e).
  const off = comparing ? "Go back to your own design to ask the tutor." : tutorIsSetUp() ? null : ERRORS.NOT_SET_UP;
  const ask = (question: string) => {
    if (!question.trim() || busy || off) return;
    setText("");
    void send(question.trim());
  };

  return (
    <section aria-label="Tutor" className="flex flex-1 flex-col">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12px] leading-4 text-pencil">
          Answers come from an AI and can be wrong. The figures come from the engine. Questions and your design are sent to Cloudflare, or to Groq when Cloudflare&apos;s daily quota is used; this site doesn&apos;t store them.
        </p>
        {items.length > 0 && <button type="button" onClick={clear} className={`${plain} h-[30px] flex-none`}>Clear chat</button>}
      </div>

      <ol role="log" aria-label="Conversation" className="mt-3">{items.map((i) => <Turn key={i.id} item={i} />)}</ol>

      {items.length === 0 && (
        <>
          {!off && (
            <>
              <h3 className="font-semibold">Ask about your design</h3>
              <ul className="mt-2 flex flex-col items-start gap-2">
                {starters(model, result).map((q) => (
                  <li key={q}><button type="button" onClick={() => ask(q)} className={`${plain} py-1.5 text-left`}>{q}</button></li>
                ))}
              </ul>
            </>
          )}
          <h3 className="mt-5 border-t border-rule pt-3 font-semibold">Not ready yet</h3>
          <ul className="mt-1 text-[13px] text-pencil">
            {LATER.map((l) => (
              <li key={l.name} className="flex justify-between gap-3 py-1.5">
                <span><span className="block font-semibold">{l.name}</span>{l.what}</span>
                <span className="flex-none">later</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <div ref={end} className="mt-auto scroll-mb-40" /> {/* clear of the question box, which sits over the end */}
      <form
        className="sticky -bottom-5 -mx-5 -mb-5 mt-4 border-t border-rule bg-pad-raised px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          ask(text);
        }}
      >
        <div id={CHECK_BOX_ID} />
        {off && <p id="tutor-off" className="mb-2 text-[13px]">{off}</p>}
        <label htmlFor="tutor-question" className="sr-only">Your question</label>
        <textarea
          id="tutor-question"
          rows={2}
          maxLength={1000}
          value={text}
          disabled={off !== null}
          aria-describedby={off ? "tutor-off" : undefined}
          placeholder="Ask a question"
          className="block w-full resize-none rounded-sheet border border-pencil bg-sheet px-2 py-1.5 placeholder:text-pencil hover:border-ink disabled:cursor-not-allowed disabled:opacity-50"
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            ask(text);
          }}
        />
        <div className="mt-2 flex justify-between gap-2">
          {/* D36: works without the AI too, so only the solution on the pad turns it off. */}
          <button type="button" onClick={() => void question()} disabled={busy || comparing} className={`${plain} h-[30px]`}>
            {questioned ? "Ask me something else" : "Question my design"}
          </button>
          {busy ? (
            <button type="button" onClick={stop} className={`${plain} h-[30px]`}>Stop</button>
          ) : (
            <button type="submit" disabled={off !== null || !text.trim()} className="h-[30px] rounded-sheet bg-pen px-3 text-[13px] font-semibold text-on-pen hover:bg-pen-deep disabled:cursor-not-allowed disabled:opacity-50">Ask</button>
          )}
        </div>
      </form>
    </section>
  );
}
