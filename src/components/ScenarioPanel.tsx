"use client";

import { useMemo } from "react";
import { SCENARIOS } from "../scenarios";
import { gradeStep } from "../scenarios/scenarios";
import { useAnalysis } from "../store/useDesign";
import { scenarioStore, useScenario } from "../store/useScenario";
import { useDocumentActions } from "./Persistence";

const secondary = "h-[30px] rounded-sheet border border-pencil bg-sheet px-3 text-[13px] font-semibold text-ink hover:border-ink";
const primary = "h-[30px] rounded-sheet bg-pen px-3 text-[13px] font-semibold text-on-pen hover:bg-pen-deep";

/** D28d: the brief, the current step's goals ticking live, hints, the solution, and leaving. */
export function ScenarioPanel() {
  const active = useScenario((s) => s.active);
  const { model } = useAnalysis();
  const scenario = active && SCENARIOS.find((s) => s.id === active.id);
  const step = scenario?.steps[active!.step];
  const graded = useMemo(() => (step ? gradeStep(model, step) : null), [model, step]);
  const { compareSolution, backToMine } = useDocumentActions();
  if (!active || !scenario) return null;
  const { showHint, nextStep, leave } = scenarioStore.getState();
  const last = active.step === scenario.steps.length - 1;

  return (
    <section aria-label="Scenario" className="mb-5 border-b border-rule pb-4">
      <p className="text-[12px] font-semibold uppercase tracking-wide text-pencil">{scenario.kind === "guided" ? "Guided build" : "Challenge"}</p>
      <h2 className="text-[20px] font-semibold leading-7">{scenario.title}</h2>
      <p className="mb-3 text-[13px] text-pencil">{scenario.brief}</p>

      {!step || !graded ? (
        <p className="mb-3 font-semibold text-pen" role="status">
          <span aria-hidden>✓ </span>Scenario complete. Every goal was met.
        </p>
      ) : (
        <>
          <h3 className="font-semibold">
            {scenario.steps.length > 1 && <span className="text-pencil">Step {active.step + 1} of {scenario.steps.length}: </span>}
            {step.title}
          </h3>
          <p className="mb-2 text-[13px]">{step.instruction}</p>
          <ul aria-label="Goals" className="mb-3">
            {graded.results.map((r, i) => (
              <li key={i} className="flex gap-2 py-1">
                <span aria-hidden className={`w-4 flex-none font-semibold ${r.pass ? "text-pen" : "text-pencil"}`}>{r.pass ? "✓" : "○"}</span>
                <span>
                  <span className="block text-[13px] leading-5">
                    <span className="sr-only">{r.pass ? "Met: " : "Not yet: "}</span>
                    {r.goal}
                  </span>
                  <span className="block font-figures text-[12px] leading-4 text-pencil">{r.detail}</span>
                </span>
              </li>
            ))}
          </ul>

          {active.kept ? (
            <div className="mb-3 rounded-sheet border border-dashed border-pencil bg-sheet px-3 py-2">
              <p className="mb-2 text-[13px]">You&apos;re looking at the reference solution, read-only. Your design is kept.</p>
              <button type="button" className={primary} onClick={backToMine}>Back to my design</button>
            </div>
          ) : (
            graded.done && (
              <div className="mb-3 flex items-center gap-3" role="status">
                <p className="font-semibold text-pen"><span aria-hidden>✓ </span>Step done.</p>
                <button type="button" className={primary} onClick={nextStep}>{last ? "Finish" : "Next step"}</button>
              </div>
            )
          )}

          {active.hints > 0 && (
            <ol aria-label="Hints" className="mb-2 list-decimal pl-5 text-[13px]">
              {step.hints.slice(0, active.hints).map((h, i) => <li key={i} className="py-0.5">{h}</li>)}
            </ol>
          )}
          {!active.kept && !graded.done && (
            <div className="mb-3 flex flex-wrap gap-2">
              {active.hints < step.hints.length ? (
                <button type="button" className={secondary} onClick={showHint}>Show a hint</button>
              ) : (
                <button type="button" className={secondary} onClick={() => compareSolution(scenario)}>Compare with the solution</button>
              )}
            </div>
          )}
        </>
      )}
      {!active.kept && <button type="button" className="text-[13px] font-semibold text-pen hover:underline hover:underline-offset-3" onClick={leave}>Leave scenario</button>}
    </section>
  );
}
