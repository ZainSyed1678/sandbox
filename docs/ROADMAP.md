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
User decision (after M19): everything must stay free to build and to run, so no paid services. The LLM review and generator (planned as M20 and M21) are dropped, along with anything that needs an API key or a paid plan. The rule-based review (M17, D26) is the app's review.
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

## Later
- Free only (user decision): multi-region (geography, latency between regions, region failure), deferred at the Phase 7 plan. Accounts and cloud saves only if a free option is chosen then; the app already saves in the browser and shares by link.
- Dropped: LLM review, LLM advisor and generator (they need a paid API key).
