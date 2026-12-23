// D38(d, e, l, r, t, u, v): draft a design, size it in code, check it, send the failures back; at most 4 model calls.
// A plain loop, not LangGraph: there is one path and no tool for the model to choose.
import { num, total, usd } from "../components/describe";
import { analyze } from "../engine/analyze";
import type { ModelNode, NodeResult } from "../engine/types";
import { modelAt } from "../scenarios/scenarios";
import type { SavedDocument } from "../store/document";
import { type ChatMessage, type Mode, type Reply, TutorError, type TutorCode } from "../tutor/api";
import { busiest, nodeLine } from "../tutor/facts";
import { budgetLines, trim } from "./budget";
import { buildDraft } from "./build";
import { checkDraft, type CheckResult, type Wanted } from "./checks";
import { grow, refusals } from "./grow";
import { rewire } from "./rewire";
import { shrink } from "./shrink";
import { copies } from "./survives";
import { connect, unread, wiringLines } from "./wiring";

const MAX_CALLS = 4; // one draft and 3 repairs, as one tutor question (D34d)

export type Ask = (messages: ChatMessage[], mode: Mode, signal?: AbortSignal) => Promise<Reply>;

export interface Drafted {
  /** The design as code sized it (D38l). */
  doc: SavedDocument;
  checks: CheckResult[];
  /** What code rewired (D38v), connected and copied (D38u), grew (D38r), shrank (D38l) and took out (D38t), in order: "api1: 2 instances → 1". */
  steps: string[];
  /** Said to the student, never sent back to the model (D38r). */
  warnings: string[];
}

export interface DraftResult {
  passed: boolean;
  /** The passing draft, or the one passing the most checks (the later on a tie); null if none loaded. */
  best: Drafted | null;
  /** Model calls answered. */
  calls: number;
  /** Why nothing could be shown, when best is null and nothing stopped the loop. */
  problem: string | null;
  /** The Worker's refusal that ended the loop early (D34e). */
  stopped: TutorCode | null;
}

/** D38(a): the student's message, built by code from the form. */
export function requestText(description: string, wanted: Wanted): string {
  return [
    `What the app does: ${description}`,
    `Users: ${num(wanted.users)}`,
    `High availability: ${wanted.highAvailability ? "yes" : "no"}`,
    `Budget: ${wanted.budget === undefined ? "none" : `${usd(wanted.budget)} a month`}`,
  ].join("\n");
}

const passes = (checks: CheckResult[]) => checks.filter((c) => c.state === "pass").length;

export async function draftDesign(
  ask: Ask,
  description: string,
  wanted: Wanted,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (call: number) => void } = {},
): Promise<DraftResult> {
  const messages: ChatMessage[] = [{ role: "user", content: requestText(description, wanted) }];
  let best: Drafted | null = null;
  let problem: string | null = null;

  for (let call = 1; call <= MAX_CALLS; call++) {
    onProgress?.(call);
    let reply: Reply;
    try {
      reply = await ask(messages, "draft", signal);
    } catch (e) {
      if (e instanceof TutorError) return { passed: false, best, calls: call - 1, problem: best ? null : problem, stopped: e.code };
      throw e;
    }
    messages.push(reply);

    const calls = reply.tool_calls ?? [];
    const judged = calls.find((c) => c.function.name === "submit_design");
    if (!judged) {
      problem = "No design was submitted.";
      messages.push({ role: "user", content: "No design was submitted. Call submit_design with the whole design." });
      continue;
    }

    const attempt = judge(judged.function.arguments, wanted);
    if ("doc" in attempt && attempt.checks[0]!.state === "pass") {
      // D38(e): a draft that doesn't load (check 1) can't be shown, so it is never the best.
      if (!best || passes(attempt.checks) >= passes(best.checks)) best = attempt;
      if (attempt.checks.every((c) => c.state !== "fail")) return { passed: true, best: attempt, calls: call, problem: null, stopped: null };
    }
    problem = attempt.problems.join(" ");
    for (const c of calls) {
      const content = c === judged ? feedback(attempt.problems, "doc" in attempt ? attempt : null, wanted) : "Only the first design in an answer is checked.";
      messages.push({ role: "tool", tool_call_id: c.id, content });
    }
  }
  return { passed: false, best, calls: MAX_CALLS, problem: best ? null : problem, stopped: null };
}

/** Build, then check; the problems are what goes back to the model. */
function judge(args: string, wanted: Wanted): (Drafted & { problems: string[] }) | { problems: string[] } {
  const built = buildDraft(args, wanted);
  if (!built.ok) return { problems: built.problems };
  const rewired = rewire(built.doc.model, wanted); // D38(v)
  const connected = connect(rewired.model); // D38(u)
  const grown = grow(connected.model, wanted); // D38(r)
  const copied = copies(grown.model, wanted); // D38(u)
  const shrunk = shrink(copied.model, wanted); // D38(l)
  const { model, steps } = trim(shrunk.model, wanted); // D38(t)
  const positions = Object.fromEntries(model.nodes.map((n) => [n.id, built.doc.layout.positions[n.id]!]));
  const doc = { ...built.doc, model, layout: { ...built.doc.layout, positions } };
  const checks = checkDraft(model, wanted);
  return { doc, checks, steps: [rewired, connected, grown, copied, shrunk].flatMap((x) => x.steps).concat(steps), warnings: refusals(model, wanted.users), problems: checks.filter((c) => c.state === "fail").map((c) => c.detail) };
}

/** D40(h): a bigger size can't fix a provider's limit. */
function overLimit(node: ModelNode, res: NodeResult): string[] {
  if (node.type !== "external" || total(res.potential.demand) <= node.params.limit) return [];
  return [`${node.id}'s limit can't be raised. Send it fewer calls, or leave it out if the description doesn't name an outside service.`];
}

/** D38(d): every failing sentence, plus the busiest part when requests fail or a backlog grows. */
function feedback(problems: string[], drafted: Drafted | null, wanted: Wanted): string {
  const lines = ["These checks failed:", ...problems.map((p) => `- ${p}`)];
  if (drafted?.checks[0]!.state === "fail") lines.push(...wiringLines(modelAt(drafted.doc.model, wanted.users)));
  const strained = drafted?.checks.filter((c) => (c.name === "works" || c.name === "keepsUp") && c.state === "fail") ?? [];
  if (drafted && strained.some((c) => c.detail !== unread(drafted.doc.model))) {
    // More than data nobody reads (D38v), which isn't a matter of load.
    const model = modelAt(drafted.doc.model, wanted.users);
    const r = analyze(model);
    const top = r.status === "invalid" ? undefined : busiest(model, r)[0];
    if (top && r.status !== "invalid") lines.push("The busiest part:", nodeLine(top, r.nodes[top.id]!)[0], ...model.nodes.flatMap((n) => overLimit(n, r.nodes[n.id]!)));
  }
  // A design that doesn't work yet was only grown; one that does ends at the smallest sizes.
  const did = strained.length ? "gave every part the size its traffic needs" : `set the smallest sizes that work${drafted?.steps.some((s) => s.endsWith(": taken out")) ? " and took out what the checks don't need" : ""}`;
  if (drafted?.steps.some((s) => s.includes(": connected to "))) lines.push("Code already added a missing connection, listed below: keep it.");
  if (drafted?.steps.some((s) => s.endsWith(" removed"))) lines.push("Code already removed a connection that can't work, listed below: leave it out.");
  if (drafted?.steps.length) lines.push(`Code already ${did}: ${drafted.steps.join(", ")}.`);
  if (drafted?.checks.some((c) => c.name === "budget" && c.state === "fail")) lines.push(...budgetLines(drafted.doc.model, wanted)); // D38(o, t)
  lines.push("Change the design so every check passes and call submit_design again with the whole design.");
  return lines.join("\n");
}
