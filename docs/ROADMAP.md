# Roadmap

Each milestone ends with: tests green, typecheck clean, review, **one commit**. Do not start the next milestone until the previous one is committed.

"Golden tests" means the per-decision test lists in [DECISIONS.md](DECISIONS.md).

## Phase 0: Foundation
**M0: Repo, docs, tooling**
- Accept: `npm test` runs green (no tests yet); docs committed. Typecheck starts with M1 (tsc needs at least one source file).

## Phase 1a: Analytical engine (headless, no UI)

**M1: Walking skeleton: Client → API → SQL DB (R = 0)**
- Scope: minimal types; demand (D3); Kahn order (D6, no cycle extraction yet); constrained forward pass (D1, D2); success (D2); latency (D4); hard-coded test registry entries for `source`, `compute`, `sqlStore` (R = 0).
- Accept: D3 single-client test; D2 under/over capacity + proportional drop; D2 chain success; D4 idle/loaded/cap/chain latency; output is finite.

**M2: Validation and contract**
- Scope: runtime schema validation (D11 stages 1–2), cycle detection + DFS extraction (D6), `invalid` / `incomplete` / `ok` statuses, null-with-status, zero cases (D2, D3).
- Accept: D6 tests; D11 contract & validation tests; D3 edge-case tests; D2 zero-case table.

**M3: Fan-out and load balancer**
- Scope: multiple outgoing edges, `ratio`, `carries`, per-class LB normalisation (D1, D5a).
- Accept: D1 routing tests; D5 carries + per-class LB tests; D2 fan-out + LB success; D4 fan-out + LB latency.

**M4: Cache**
- Scope: hit rate on reads, write-through cost, cache-aside via miss edge, double-count lint (D1, D5b).
- Accept: D1 cache test; D5 inline / cache-aside / lint tests; D2 + D4 cache tests.

**M5: Queue and worker**
- Scope: sync publish, async consume, isolation (D2, D4).
- Accept: D2 queue-publish + async-isolation tests; D4 queue latency test.

**M6: SQL replicas**
- Scope: two-pool model, replication from accepted writes, replication-pressure warning (D5c, D16).
- Accept: D5 SQL tests except "primary down" (moved to M8); all D16 tests.

**M7: NoSQL store and DNS resolver**
- Scope: `store` (`nosql`), `resolver` (`dns`) (D5d, D7, D17).
- Accept: D5 NoSQL test; D7 tests except kill/SPOF/bottleneck/scaling (M8, M9); all D17 tests.

**M8: Failure injection**
- Scope: kill flags, SQL primary kill, LB health checks, queues skipping dead consumers, stale-read warning (D9, D18).
- Accept: all D9 tests except Restore All (frontend, M12+) and cost (M10); all D18 tests; D7 killed-DNS tests.

**M9: Bottlenecks, SPOFs, scaling**
- Scope: unconstrained pass, current/potential bottlenecks, SPOF simulation, scaling recommendations, benchmark (D10, D19).
- Accept: all D10 and D19 tests; benchmark ≤ 100 ms for 200 nodes / 400 edges (`npm run bench`).

**M10: Cost**
- Scope: per-node monthly cost, total, recommendation cost deltas (D20; resolves D12's cost half).
- Accept: all D20 tests; D9 "cost unchanged while killed".

**M10b: SQL recommendation fix** (D21)
- Scope: replace D19d's SQL selection rule with the cheapest design that meets τ; no recommendation when already within target.
- Accept: all D21 tests.

**Phase 1a exit:** every invariant in ARCHITECTURE.md has a test; all golden tests pass.

## Phase 1b: Registry expansion
**M11: CDN, API Gateway, Object Storage** as registry entries (D8, D22).
- Step 1: behaviour lookup refactor (D22a); existing suite green with no test edits.
- Step 2: the three components (D22b–c); one template-style test per component; assumptions documented in the registry.

## Phase 2: Frontend (last, after the engine work)
- **UI mockup (before M12):** one throwaway HTML page with precomputed engine results to agree the layout; reviewed visually, no tests.
- **M12:** Next.js app, React Flow canvas, component palette, connect/edit nodes.
  - Layout: Next.js App Router at the repo root (`src/app`, `src/components`, `src/store`); the engine in `src/engine` is untouched and imports nothing from the UI.
  - Design store (Zustand, `src/store`): add a node from the palette (default parameters, id = type + lowest free number), connect two nodes (ratio 1, carries both; no self-edges, no duplicate source→target), edit parameters, delete nodes (with their edges) and edges. `toModel()` returns an engine `Model` that `analyze()` accepts. Tested with Vitest first.
  - Editor: palette (drag or click to add), pad canvas, inspector for the selected node or edge. Styled from DESIGN.md (pad grid, ink-ruled cards, Overpass). Desktop first; keyboard delete and focus states.
  - Accept: store tests green; `npm run typecheck` clean; editor checked in the browser (add, connect, edit, delete); no analysis results on screen yet (M13).
- **M13:** Live results: node colouring, edge labels, results panel, users slider + numeric input.
  - Analysis runs on every edit (`analyze(toModel())`, memoised once per design state); the engine is untouched.
  - Results text lives in pure functions (`src/components/describe.ts`), tested first with hand-calculated numbers: formatting (floor percentages so nothing rounds across 70% or 100%), load level, worked lines, verdict sentence, grouped fixes (no Apply button; Apply and Preview come later), single points of failure, latency text.
  - Top bar: users slider + number box, then share succeeding, average latency ("unbounded" when saturated, "n/a" when every request fails) and monthly cost.
  - Canvas: each card shows its load bar (0–200%, ticks at 70% and 100%) coloured by level, the worked line under it, and a single-point-of-failure mark; edges are labelled with req/s.
  - Right panel, one panel: nothing selected ⇒ verdict, working, fixes, single points of failure, cost, issues (an invalid design lists its errors instead); a component selected ⇒ its edit fields, then its traffic, time, fix and cost.
  - Accept: describe tests green; `npm run typecheck` clean; benchmark unchanged; checked in the browser on an undersized 3-tier, a tied fan-out and an invalid design.
- **M14:** Persistence: localStorage autosave, JSON import/export (validated via the D11 schema).
  - Saved document per D23: `src/store/document.ts` builds it from the store and parses it back (`version` check, D11 stage 1–2 via `validateSchema`, duplicate ids and missing endpoints rejected; loops and routing mistakes load). Tested first with Vitest.
  - Autosave to `localStorage` (debounced; never before the saved design is read; a rejected save is reported and not overwritten until the next change). The viewport is saved with the layout.
  - Top bar: Export (downloads `design.json`), Import (file picker; every problem listed if rejected), New design (after a confirmation).
  - Accept: document tests green; `npm run typecheck` clean; benchmark unchanged; checked in the browser: reload keeps the design and view, export then import restores it, a broken file lists its problems, New design clears.
- **M15:** Failure-injection controls, read-only/annotation canvas mode.
  - Decisions per D24: Kill / Restore (and Kill primary on SQL) in the component panel; failure banner with Restore per failure and Restore All; kills saved with the design; read-only flag enforced in the store (users, kills and selection still work); text notes on the pad saved in the layout. Apply/Preview of fixes is not in M15.
  - Store and document tested first with Vitest (D24 tests); the engine is untouched.
  - Accept: store and document tests green; `npm run typecheck` clean; benchmark unchanged; checked in the browser: kill and restore an API behind an LB and a SQL primary, Restore All, reload keeps kills and notes, read-only blocks editing but not the users number or kills.

## Phase 3: Review and content
Order agreed with the user: templates first (they are the golden graphs and review fixtures), then review, then the share link. The LLM review stays in Later.
- **M16:** Templates (D25, recorded at the start of M16).
  - The four SPEC templates (Monolith; Classic 3-tier; Read-heavy with Cache and CDN → Object Storage; Async API → Queue → Workers → DB) as D23 saved documents loaded through `parseDocument`, each at a user count where something worth explaining happens, with M15 notes.
  - Templates menu in the top bar; replaces the current design after a confirmation, like New design.
  - Accept: golden tests with hand-calculated headline numbers per template (busiest part, share succeeding, cost) written before running; any engine disagreement is stopped and raised, not "fixed" in the test; typecheck clean; benchmark unchanged; each template opened in the browser.
- **M17:** Rule-based review (D26, recorded at the start of M17).
  - Pure functions in `src/review/` reading the model and the analysis result; the engine is untouched. Findings carry a severity, an explanation and the components they concern.
  - Only what the numbers can't show (user decision): read-heavy client with no cache, a client straight to a database, workers fed synchronously instead of through a queue, DNS spreading to servers with no LB. SPOFs stay with the engine's simulated list (D10c); no replica-based SPOF rule.
  - Review section in the results panel, each finding linked to its components.
  - Accept: every rule has a firing test and a non-firing test; the four templates produce the findings D26 states; typecheck clean; checked in the browser.
- **M18:** Share link (D27, recorded at the start of M18).
  - The D23 document compressed with the browser's `CompressionStream` and put in the URL fragment (`#d=…`), so it never reaches a server; no new dependency. Opening it goes through `parseDocument` (D23b) with a length guard.
  - Opening a link (user decision): if the pad already has a design, confirm before replacing it; the shared design opens read-only (D24b), and the reader can switch read-only off to edit their copy.
  - Accept: encode/decode round-trip and rejection tests; typecheck clean; checked in the browser: copy link, open in a fresh tab, confirmation when a design exists, broken link lists its problems.

## Phase 4: Build and hardening
User decision (after M19): everything must stay free to build and to run, so no paid services. The LLM review and generator (planned as M20 and M21) are dropped, along with anything that needs an API key or a paid plan. The rule-based review (M17, D26) is the app's review. (Amended by the plan for Phases 8–12: AI is allowed again on free tiers that can't bill.)
- **M19:** Production build and hardening (no new decision unless the build forces one).
  - `npm run build` passes and `npm start` serves the app; fix whatever the build finds (server/client boundaries, browser-only APIs during prerender).
  - Autosave survives `localStorage` being full or disabled: the write failure is reported once in the problem banner instead of throwing.
  - A killed node's panel stops describing traffic it doesn't get ("Each request spends here", "Dropped 100%" of 0), test first in `describe.ts`.
  - Accept: build output shown; tests green; typecheck clean; benchmark unchanged; the built app checked in the browser.

## Phase 5: Guided scenarios
Free only, all in the browser; grading uses the engine's numbers, never an AI. User decisions: both guided builds (ordered steps, each unlocking the next) and challenges (goals only, any design that meets them passes); goals checked live as the design changes; hints on request, then the reference solution; finished scenarios remembered in this browser.
- **M20:** Scenario format and grading (D28, recorded at the start of M20).
  - Pure module in `src/scenarios/`: a scenario is an id, title, brief, kind (guided or challenge), starting D23 document, and steps (a challenge has one), each with goals and hints, plus a reference solution document.
  - Goals come from a small closed set of checks on the model and its analysis (for example: share succeeding at a user count, monthly cost at most, no single point of failure, success with a named node killed, a component type present). Each check is run at its own user count and kills, so it doesn't depend on the slider, and returns pass or fail with a sentence built from the real numbers.
  - Accept: every check has passing and failing tests with hand-calculated numbers, written first; scenario documents validated through `parseDocument`; typecheck clean; benchmark unchanged.
- **M21:** Scenario player.
  - A Scenarios menu; starting one replaces the pad after the usual confirmation. A brief panel beside the pad lists the current step's goals, each ticking live; a guided build moves to the next step when every goal passes.
  - Hints revealed one at a time; after the hints, the reference solution opens read-only to compare, and the student's own design for that scenario is kept so they can return to it.
  - Progress (finished scenarios, current step) kept in `localStorage`, refused storage handled as in D23c.
  - Accept: store and progress tests written first; typecheck clean; build passes; a scenario played start to finish in the browser.
- **M22:** Scenario content.
  - Four or five scenarios across both kinds, for example: scale the monolith, survive a server dying, cut the bill, a million readers, a backlog that never drains.
  - Accept: per scenario, golden tests that the starting design fails and the reference solution passes each goal, with hand-calculated numbers written before running; each played in the browser.

## Phase 6: Learn classic architectures
Free only, all in the browser; every number a lesson shows comes from the engine, never written by hand into the prose. User decisions: its own page (`/learn`), separate from the sandbox; the four templates annotated plus three or four new classic designs the engine can model; each lesson a guided walkthrough (numbered stops that highlight parts and set users or kill a part to show what happens); a lesson can be opened in the sandbox as an editable copy. No reading progress is kept, and lessons don't link to scenarios.
- **M23:** Lesson format and walkthrough (D29, recorded at the start of M23).
  - Pure module in `src/learn/`: a lesson is an id, title, one-line summary, a D23 document (shown read-only), and ordered stops. Each stop has a title, text, the components it highlights, and optionally its own user count and kills.
  - A stop's numbers are computed like a goal (D28b): kill flags cleared, the stop's users and kills applied, the engine run; the text can name a closed set of live values (success, cost, a node's load) so prose and numbers can't drift apart.
  - `validateLesson` lists every problem: documents that don't parse, highlights or kills naming components that aren't there, a lesson with no stops.
  - Accept: tests written first, with hand-calculated numbers, for stop analysis and validation; typecheck clean; benchmark unchanged.
- **M24:** The Learn page.
  - `/learn` lists the lessons; a lesson shows its design read-only on a pad with the walkthrough beside it: Back and Next, the current stop's highlights on the cards, the pad's users and kills following the stop, its live numbers. A link between the sandbox's top bar and `/learn` both ways.
  - **Open in the sandbox** copies the lesson's design to the pad as an editable design, with the usual confirmation when the pad has one (how the design crosses from `/learn` to the sandbox is decided in D29; the static build has no server).
  - Accept: typecheck clean; build passes with the new route; a lesson walked through and opened in the sandbox in the browser.
- **M25:** Lesson content.
  - The four templates annotated, plus three or four new classics the engine can model, for example: a URL shortener (cache-heavy reads), a news feed (fan-out through a queue), image hosting (CDN and object storage), job processing (workers draining a queue). Each lesson says what the model leaves out (D8 limits).
  - Accept: per lesson, golden tests for every stop's numbers, hand-calculated before running; every lesson passes `validateLesson`; each walked through in the browser.

## Phase 7: Engine v2
Paused after M27 (user decision): M28–M30 wait until Phases 8–12 are done.

Free only, all in the browser; the engine stays pure, deterministic and hand-checkable. User decisions: retries, failover, cache expiry (TTL) and time-based simulation, in that order; multi-region left for later; **every new behaviour is opt-in and off by default**, so saved designs, share links, templates, scenarios, lessons and every existing golden number are unchanged (a test asserts this for each milestone); each feature ends with teaching content that shows it (a lesson stop or a scenario).
- **M26:** Retries (D30, recorded at the start of M26).
  - An optional retry count on a client (and on connections out of a server, if the decision finds that teachable): a dropped request is tried again, so success rises while the offered load on the overloaded part multiplies. Steady state: offered = d-weighted geometric sum, hand-checkable; a retry storm shows as load above 100% that more retries make worse. Latency adds the time of the failed tries.
  - UI: the retry field in the panel, retries shown in the worked sums. Content: a lesson stop or scenario on a retry storm.
  - Accept: golden tests first (the sum, success, latency, a storm that tips a part over 100%); existing numbers unchanged; typecheck clean; benchmark ≤ 100 ms; checked in the browser.
- **M27:** Failover (D31).
  - Opt-in per SQL node: a killed primary promotes a replica, so writes continue on the remaining pool (and the SPOF list, D10c, follows). Opt-in per cache: a dead cache falls back to its origin, so reads continue at the origin's load. Revisits D16 and D18 only where the option is on.
  - Content: a stop or scenario where failover removes a single point of failure and shows what the fallback costs the origin.
  - Accept: golden tests first; option off ⇒ identical results; SPOF and recommendation tests updated by hand; checked in the browser.
- **M28:** Cache expiry (D32).
  - Opt-in per cache or CDN: a TTL and a key count give the hit rate from the request rate (more traffic ⇒ more hits) instead of a typed-in hit rate. A closed-form steady-state formula, documented with its assumptions (uniform keys, D5d).
  - Content: a stop showing a cache that gets better under load.
  - Accept: golden tests first for the formula and its edge cases (no traffic, TTL 0); typed hit rate unchanged when the option is off; checked in the browser.
- **M29:** Time-based simulation, engine (D33).
  - A second, pure mode beside the steady-state engine: step through time (for example one-minute steps) with a traffic profile (constant, ramp, spike), carrying state between steps: queue backlog length and job wait, replication lag. Each step reuses the steady-state analysis for its traffic, so the two modes agree when nothing changes over time.
  - Accept: golden tests first (a backlog that grows then drains, lag that builds under replication pressure, the constant profile matching steady state at every step); benchmark for a long run.
- **M30:** Time-based simulation, UI and content.
  - A timeline under the pad: pick a profile, play or scrub; cards and headline results follow the chosen moment; a chart of backlog, lag and success over time.
  - Content: a lesson or scenario where a backlog drains after a spike, and the Async lesson's "steady state, not a timeline" stop updated to point to it.
  - Accept: typecheck clean; build passes; played in the browser.

## Phases 8–13: AI and low-level design
User decisions, for all five phases:
- **Purpose:** a portfolio project that is also a real learning tool. No deadline. Order: tutor, fine-tune, knowledge, agents, low-level design (LLD), then M28–M30.
- **Free tiers only**, never one that can bill (no card on file, no paid plan). When a quota runs out, the AI says so and the rest of the app keeps working.
- **The engine is always right.** Every number the AI states about a design comes from an engine call. Scenario grading stays AI-free. `src/engine` stays untouched by AI code.
- **The AI suggests; the student applies.** It never edits the pad itself.
- **Privacy:** accounts are optional (D42, amending "no accounts"); chats are never stored; only anonymous totals are kept (errors, response time, quota used, thumbs up/down).
- **Not doing:** CI/CD (tests, typecheck and build are run by hand before each push), a mock interview, Docker, and training on Claude or ChatGPT output. The repo stays private for now.

Each milestone's decision is recorded in DECISIONS.md at its start, numbered from D34 (D32 and D33 are reserved for M28 and M29). Percentages below are starting targets, to be adjusted with the user after the first real run.

## Phase 8: AI tutor
- **M31:** Spike and Worker.
  - Spike first: LangGraph.js running in the browser, with its effect on page size measured. If it fails or is too heavy, stop and bring the user options.
  - The Cloudflare Worker gains one AI route beside the static files: it holds the system prompt and passes messages to Workers AI (start with GLM-4.7-Flash, as Qwen3-30B has been deprecated (D34b); the evals decide whether Granite 4.0 Micro is good enough). The engine does not run in the Worker (10 ms CPU limit on the free plan).
  - Limits: about 15 questions per person per day, a bot check, a cap on message size, and a clear "out of quota for today" answer.
  - Accept: limit and validation tests with a fake model; typecheck clean; build passes; the static pages still work with the AI route down; the real cost per answer measured (estimate: 55 neurons on GLM-4.7-Flash, of 10,000 a day shared by all users).
- **M32:** Tutor.
  - The agent loop runs in the browser and calls the engine through one tool, `what_if`: change users, take a part down, change instances (D35b). It works on a copy of the design, so the pad never changes.
  - Chat panel: guides first (a question or a hint), gives the full answer when asked; inside a scenario, hints only.
  - A number check in code: any figure about the design that doesn't match an engine result stops the answer from being shown.
  - Accept: tool and number-check tests written first, with a fake model; checked in the browser on the four templates.
- **M33:** Question my design.
  - Code chooses what to ask about; the AI only words the question. Two kinds: weak parts (near capacity, single points of failure, review findings) and other styles (SQL or NoSQL, direct call or queue, cache or read replicas).
  - Up to 3 questions, only when the student clicks the button. For another style, both versions' engine numbers can be shown side by side.
  - Accept: a firing and a non-firing test for every rule, hand-calculated; checked in the browser.
- **M34:** Evals. Done 2026-12-15 (D37); GLM-4.7-Flash kept.
  - About 50 fixed questions with known answers, run on demand and before an AI release (they use the same daily quota as users).
  - Targets: design numbers match the engine 100%; names the right bottleneck or failure at least 90%; gives away a scenario's solution never.
  - Accept: one command prints the scores; GLM-4.7-Flash and Granite compared and the model chosen from the result.

## Order from here
User decision, 2026-12-15: the agents and the fine-tuned models come first. Milestone numbers are unchanged.

**Version 1 first** (user, 2026-12-23): before M35, finish what makes the app live with a working AI tutor. M35 onwards is version 2, in the order below.
- M50: Groq is off on the live site (user, 2026-12-24) until the last 3 drafts have run (`budget-ha-booking`, `budget-ha-feed`, `budget-ha-files`) and the under-18 question is settled. The tutor evals are done: both safety targets met with today's number check. Drafts: 31 of 32 pass with the 2,000-token limit (D39o). Its agreement has been read (D39m).
- Go live: the Turnstile site key in `src/tutor/botCheck.ts`, the Worker secrets, a deploy, then a check of the live site (tutor, Draft a design, CPU time on the free plan).
- The tour character and the stone sound: no permission found for either; the user decided to keep both (2026-12-24).

1. **M40** design generator (Phase 11).
   - **M50** Groq fallback (D39, accepted 2026-12-17): Groq answers when Cloudflare's daily quota is used. Built 2026-12-23; the evals (two days) and the user's switch-on are left. Before M35.
2. **M35–M36** fine-tuned explainer: dataset, then training and comparison (Phase 9).
3. **M46–M47** fine-tuned design assistant, with two jobs until M38's notes exist (Phase 13).

**M51–M57 come before M35** (user, 2026-12-23): see Phase 14 below.

Everything else waits, in its old order, under "Waiting" below: M37, M38–M39, M41, M42–M45, M48–M49.

## Phase 11: Agents
- **M40:** Design generator. Screen built 2026-12-17 (D38q); both targets met 2026-12-24: 80% on the first draft (target 70%), 91% after repairs (target 90%), one run (D38w).
  - Describe an app; the AI drafts a design; code checks it; a failed check goes back with the engine's reason, up to 3 repairs. The result opens as a preview to accept or reject. If it still fails, the best attempt is shown with what is wrong.
  - Checks: loads through `parseDocument` with no engine errors; at least 99% of requests succeed at the users asked for; no single point of failure if high availability was asked for; within the budget if one was given; not oversized (no component could lose an instance and still pass the other checks).
  - Accept: a passing and a failing test for every check, hand-calculated; on about 30 fixed descriptions, at least 70% pass on the first draft and 90% after repairs.

## Phase 14: New building blocks
Rules, golden numbers and the user's choices: D40 (accepted 2026-12-23). Before M35; the rest of version 1 stays open alongside. The new parts come first (user, 2026-12-23). Nothing is pushed until the user has previewed all five new parts (M52–M56) locally; this replaces "live before the next" for them (user, 2026-12-23).

Every milestone: golden tests first; existing templates, scenarios, lessons and links unchanged; typecheck clean; build passes; benchmark ≤ 100 ms; checked in the browser; tutor and Draft a design support, tried once each on the real model; one commit, live before the next. M52–M56 each add one lesson.
- **M51:** Done 2026-12-23 (`a7099b2`). Calculated figures (D40b): capacity, latency and price from cores and work per request, and an Assumptions section in the panel, locked in scenarios.
- **M52:** Done 2026-12-23 (`8a76d4b`), live. Search index (D40c).
- **M53:** Done 2026-12-23 (`8a76d4b`), live. External service (D40d).
- **M54:** Done 2026-12-23 (`8a76d4b`), live. Pub/sub topic (D40e). The real model has not drafted one yet: it picks a queue.
- **M55:** Done 2026-12-23 (`8a76d4b`), live. Rate limiter, with throttled apart from failed (D40f).
- **M56:** Done 2026-12-23 (`8a76d4b`), live. SQL sharding (D40g). The real draft that needs shards adds them but runs out of tries.
- **App lessons (D41):** Done 2026-12-23 (`8cac171`). Ten popular apps on the Learn page, asked for by the user before M57.
- **M57:** Done 2026-12-23 (`8a4ab50`), waiting for the user's review of D40m. The Flash sale challenge (D40m), and the full tutor and draft evals on the new parts (D40n): tutor safety targets met; drafts fell to 76% after repairs on the same 30 (target 90%), then 83% once repairs named the missing connection (D40o).

## Phase 15: Accounts, cloud saves and progress
Asked for by the user (2026-12-24). Rules, limits and golden checks: D42 (accepted 2026-12-24).
- **M58:** Built 2026-12-24, waiting for the user's review. Lesson progress in the browser, with ticks and counts. No account needed.
- **M59:** Optional GitHub sign-in on Cloudflare D1, sign-out, delete my account. Done 2026-12-24, live.
- **M60:** Named designs in the cloud, and progress that follows the account. Done 2026-12-24 (`5e56bda`), live.
- Accept, each: D42(h)'s checks written first; everything works signed out as before; typecheck clean; build passes; checked in the browser; one commit.

## Phase 9: Fine-tuned explainer
One narrow job: turn engine results into a clear explanation of why a design broke. Not a general system design expert. Python code lives in `training/`, separate from the app and its build; weights go on Hugging Face, not in git.
- **M35:** Dataset.
  - The engine generates thousands of varied designs with correct results; an open-licence model writes the explanations; a checker rejects any example whose numbers don't match the engine.
  - About 200 examples reviewed by the user are the test set, kept out of training.
  - Accept: checker tests first; no design appears in both training and test sets; counts of kept and rejected examples recorded.
- **M36:** Training and comparison.
  - QLoRA on an open-licence base of about 1.5–3B, on the user's 6 GB GPU or free Colab.
  - Accept: the base model and the fine-tuned one scored on the same test set; results written up whichever wins.

## Phase 13: Fine-tuned design assistant and AI-drafted LLD
Approved by the user (2026-12-15); M46–M47 moved ahead of Phases 10 and 12 by the user the same day (see "Order from here"). The work centres on a much better fine-tuned model and, later, on the AI drafting the low-level design. Phase 9's model stays the narrow explainer; this phase widens it. Every job stays checked by code and the engine. The details below are proposals from the 2026-12-15 discussion, settled when the phase is reached.
- **M46:** Where the model runs.
  - Measure Cloudflare's hosted fine-tunes (LoRA adapters: which base models, size limits, whether still free) against Phase 9's model in the browser.
  - Accept: a written decision with measurements; nothing trained for it until the user accepts.
- **M47:** Build, improve, explain.
  - One model, two jobs for now: draft a design from a description (it must pass M40's checks), and suggest improvements (each tested with `what_if` before it is shown).
  - The third job, the pros and setbacks of a choice (only from the reviewed notes of M38), waits until those notes exist (user, 2026-12-15).
  - Accept: checker tests first; a test set reviewed by the user and kept out of training; scored against GLM on the M34 evals extended with the two jobs.

## Waiting
In this order once the three steps above are done, unless the user changes it.

**From Phase 9**
- **M37:** Offline tutor in the browser.
  - Only if the fine-tuned model beats its base. Runs through WebLLM (WebGPU): opt-in, laptops only, with the download size (about 1–2 GB expected) shown before it starts. The number check from M32 applies here too.
  - Accept: works offline after the download; a browser without WebGPU says so and keeps the hosted tutor.

**Phase 10: Knowledge**
- **M38:** Concept notes.
  - 30–40 short notes (caching, replication, queues and so on), each a readable page. Links to outside sources, but no copied text.
  - Accept: every note reviewed by the user; every figure about the model matches DECISIONS.md.
- **M39:** RAG with citations.
  - The notes and lessons are indexed (Cloudflare free tier); the tutor cites the note it used, as a link to its page.
  - Accept: the evals gain citation questions, with a relevant note cited at least 90%; a question the notes don't cover is said to be not covered.

**From Phase 11**
- **M41:** MCP server.
  - A small package run on the user's own computer, exposing `analyze`, `review` and `share link` to AI clients. No hosting and no quota.
  - Accept: tool tests; used from one real MCP client.

**Phase 12: Low-level design**
Double-click a component to open its inside view. Object-oriented LLD (class diagrams, patterns) is left for later.
- **M42:** Inside the SQL database: tables, indexes and queries. Main lesson: a missing index turns a lookup into a full table scan.
- **M43:** Inside the cache: keys, expiry and eviction.
- **M44:** Inside the API server: endpoints and request steps.
  - M42–M44 accept: the maths is recorded first and lives in a pure module with hand-calculated tests; saved with the design, and older designs still load; checked in the browser.
- **M45:** Inside choices change the main canvas.
  - Opt-in and off by default: for example, removing an index lowers the database's capacity and the whole system's numbers follow.
  - Accept: golden tests first; option off ⇒ identical results for every template, scenario and lesson; benchmark ≤ 100 ms; a lesson stop or scenario that teaches it; the tutor can explain it.

**From Phase 13**
- **M48:** AI-drafted low-level design.
  - From the pad and one line on what the app does, the AI fills the M42–M44 inside views: endpoints, tables and indexes, cache keys and expiry, queue messages. Code checks the draft against the design (every endpoint reads or writes a table that exists, a frequent lookup has an index); a failed check goes back with the reason; the student edits the result; the engine supplies every number.
  - Accept: a firing and a non-firing test for every check; pass rate on about 30 fixed designs recorded before and after repairs; the cost per draft measured.
- **M49:** Second training round and the switch.
  - Retrain with low-level drafting as another job.
  - Ships in place of GLM only if it beats it: design numbers 100%, right bottleneck at least 90%, drafts passing at least 90% after repairs, a scenario's solution never given away. Otherwise GLM stays.
  - Accept: one command prints both models' scores; the decision written up.

## Later
- Monitoring, moved out of M34 by the user (2026-12-15) to get to the AI work sooner: anonymous totals (errors, response time, quota used) and Helpful / Not helpful votes, as designed in D37f. Not built; until then nothing is kept at all.
- Free only (user decision): multi-region (geography, latency between regions, region failure), deferred at the Phase 7 plan. Accounts and cloud saves only if a free option is chosen then; the app already saves in the browser and shares by link.
- CI/CD, object-oriented LLD, and making the repo public (first settle the rights to the tour character and the stone sound; this also matters for the live site).
