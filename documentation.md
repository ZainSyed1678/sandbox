# Progress Log

What has been built, what it means, and what's next. Newest at the bottom.
Formulas live in [docs/DECISIONS.md](docs/DECISIONS.md); milestones in [docs/ROADMAP.md](docs/ROADMAP.md).

## Status

| Milestone | Status |
|---|---|
| M0: Repo, docs, tooling | ✅ Done (commit `f3507e4`) |
| M1: Walking skeleton (Client → API → SQL DB) | ✅ Done |
| M2: Validation and contract | ✅ Done |
| M3: Fan-out and load balancer | ✅ Done |
| M4: Cache | ✅ Done (commit `653e473`) |
| M5: Queue and worker | ✅ Done |
| M6: SQL replicas | ✅ Done |
| M7: NoSQL store and DNS resolver | ✅ Done |
| M8: Failure injection | ✅ Done |
| M9: Bottlenecks, SPOFs, scaling | ✅ Done |
| M10: Cost | ✅ Done |
| M10b: SQL recommendation fix (D21) | ✅ Done (commit `9fe9365`) |
| M11: CDN, API Gateway, Object Storage | ✅ Done (commit `d9acf47`) |
| M12: Editor (Next.js, palette, pad, inspector) | ✅ Done (commit `715e45b`) |
| M13: Live results | ✅ Done (commit `6622ef5`) |
| M14: Persistence (autosave, import, export) | 🟡 Done, uncommitted |
| UI mockup (throwaway) | ✅ Engineering Pad (commit `1c1470a`) |

---

## Working agreement
Claude writes the engine code test-first; the user reviews each step (changed after step 2).

---

## M0: Foundation

**Done**
- Design review settled the engine model in 11 decisions (D1–D11): weighted-edge routing, overload and success rates, workload inputs, latency, read/write paths, cycles, DNS, component scope, failure injection, bottlenecks/SPOFs/scaling, engine contract.
- Docs: `docs/DECISIONS.md` (the maths), `docs/ARCHITECTURE.md` (the pipeline map), `docs/ROADMAP.md` (milestones + acceptance criteria), `CLAUDE.md` (working rules).
- Tooling: TypeScript (strict), Vitest, git with LF line endings.

---

## M1: Walking skeleton

Goal: analyse `Client → API → SQL DB` end-to-end before adding other behaviours.

**Planned steps**
1. ✅ Client demand (D3)
2. ✅ Node acceptance: overload (D2)
3. ✅ Topological order: Kahn's algorithm (D6)
4. ✅ Forward pass: push accepted traffic along edges (D1)
5. ✅ Backward pass: success rates (D2)
6. ✅ Backward pass: latency (D4)
7. ✅ `analyze()` gluing it together, then commit M1

### Step 1: Client demand (D3) ✅
- **File:** `src/engine/demand.ts`, tests in `demand.test.ts` (6 passing).
- **What it does:** splits `totalUsers` across clients by `userShare`, converts requests/minute to requests/second, splits into reads and writes.
- **Concepts**
  - *Single source of truth:* per-client users are derived from one global number, never stored, so they can't disagree.
  - *No rounding:* 1,000 users over 3 clients is 333.33… each; rounding happens only in the UI.
  - *Known gap:* all shares = 0 gives `NaN`. M2 validation rejects that input before it gets here.

### Step 2: Node acceptance (D2) ✅
- **File:** `src/engine/accept.ts`, tests in `accept.test.ts` (7 passing).
- **What it does:** a node accepts at most its capacity. Excess traffic is dropped, with reads and writes cut by the same proportion.
- **Concepts**
  - *Offered load vs utilization:* offered load (`offered / capacity`) can be 140%, which is the "you're overloaded" number. Utilization (`accepted / capacity`) never exceeds 100%, which is what the hardware actually does.
  - *Drop fraction `d`:* the share of requests rejected. It feeds the success rate in step 5.
  - *Zero cases:* dividing by zero would produce `NaN`/`Infinity`, so the three zero cases are handled explicitly (D2 table).
  - *Order of checks:* capacity 0 is handled first (covers both "down" rows), then zero traffic, then the normal formula. This means no division by zero can be reached.

### Step 3: Topological order (D6) ✅
- **File:** `src/engine/order.ts`, tests in `order.test.ts` (10 passing).
- **What it does:** orders nodes so every node comes after all nodes that send it traffic. The forward pass walks this order; the backward passes walk it in reverse.
- **Concepts**
  - *Kahn's algorithm:* count each node's incoming edges (in-degree). Nodes with 0 are "ready". Repeatedly take a ready node, output it, and decrement its children's counts; a child reaching 0 becomes ready.
  - *Cycle detection for free:* nodes in a cycle never reach in-degree 0, so they are left in `unprocessed`. So is anything downstream of a cycle; telling the two apart needs DFS (M2).
  - *Determinism:* when several nodes are ready, take the smallest id. Plain `<` comparison is used instead of `localeCompare`, which can differ between machines and locales.
  - *Deliberate shortcut:* the ready list is re-sorted on every pop (O(n² log n)). That's fine for canvas-sized graphs; swap in a heap only if the M9 benchmark says so.

### Step 4: Forward pass (D1, D2) ✅
- **File:** `src/engine/forward.ts`, tests in `forward.test.ts` (8 passing). `Edge` gained `ratio`.
- **What it does:** visits nodes in topological order. Each node's offered traffic is its own demand (clients) plus everything arriving on incoming edges; it accepts up to capacity (step 2) and sends `accepted × ratio` down each outgoing edge.
- **Concepts**
  - *Why topological order matters:* when a node is visited, every node that feeds it has already pushed its traffic, so its offered total is complete.
  - *Accepted, not offered, flows on:* an overloaded API shields the DB behind it. This is exactly what makes "hidden bottlenecks" possible (D10, M9).
  - *Clients as capacity ∞:* reuses `accept()` with no special case; `x / ∞ = 0`, so outputs stay finite.
  - *Purity:* demand is copied before accumulating, so the caller's input is never mutated.
  - *Behaviour doesn't matter yet:* compute and a single-pool SQL DB behave identically in the forward pass; behaviours start to differ with LB (M3) and cache (M4).
  - *Deliberate shortcut:* every node scans the full edge list (O(nodes × edges)). Fine at canvas scale.

### Step 5: Success rates (D2) ✅
- **File:** `src/engine/success.ts`, tests in `success.test.ts` (8 passing).
- **What it does:** walks the topological order *in reverse* (DB first, client last) and computes, per node and class, the probability that a request entering that node succeeds: `s = (1 − d) × Π s_child^ratio`.
- **Concepts**
  - *Why reverse order:* a node's success depends on its children's, so children must be computed first. Reverse topological order guarantees that.
  - *Failures compound by multiplication:* if the API drops 50% and the DB drops 20% of what reaches it, only 0.5 × 0.8 = 40% of requests succeed end to end.
  - *Fan-out uses a power:* a request that makes 3 DB calls succeeds only if all 3 do: 0.9³ = 0.729. This assumes failures are independent (D2); real failures are often correlated.
  - *`0 ** 0 = 1`:* an edge with ratio 0 makes no calls, so a dead node behind it causes no failures. JavaScript's `**` already gives that.
  - *Errors, not load:* downstream failure lowers upstream *success*, but doesn't add load upstream. Retries (which would) are v2.

### Step 6: Latency (D4) ✅
- **File:** `src/engine/latency.ts`, tests in `latency.test.ts` (11 passing). New types: `PerClass<T>`, `LatencySettings`, `NodeLatency`.
- **What it does:** per node, the mean time spent inside it (`W`) and p50/p95 when stable; then, walking backwards, the end-to-end mean latency of a request entering each node (`L`), including downstream calls, network hops and fast failures.
- **Concepts**
  - *Queueing (M/M/1):* `W = S / (1 − ρ)`. At 50% utilization a request waits as long as it is served (W = 2S); near 100% the wait explodes. This curve is the core lesson of capacity planning.
  - *Display cap:* ρ is capped at 0.99 (W ≤ 100·S) so numbers stay finite. Any node at ≥ 99% offered load is flagged *saturated*: its number is a bound, not an estimate, and that "unreliable" flag spreads to every caller that sends it traffic.
  - *Percentiles:* response time in M/M/1 is exponential, so p50 = W·ln2 and p95 = W·ln20 ≈ 3W. Only shown for stable nodes.
  - *Failures inside latency:* a dropped call costs `fastFailMs` instead of the full path: `L' = (1−d)·L + d·fastFail`. One formula covers partial drops and dead nodes.
  - *Sequential fan-out:* 3 DB calls cost 3 × (hop + DB latency). Pessimistic if the code calls in parallel (documented in D4).
- **Floating-point care:** the threshold test was first drafted with capacity `100 / 0.99`, which can round to a load of 0.98999…, just under the threshold. It was changed before running to inputs whose ratio is exact (99/100). Thresholds compared with `>=` need inputs chosen with float rounding in mind.

### Step 7: `analyze()` (D11, D2/D4 aggregates) ✅
- **Files:** `src/engine/analyze.ts`, `src/engine/registry.ts`, tests in `analyze.test.ts` (8 passing). New types: `Model`, `ModelNode`, `Settings`, `Outcome`, `NodeResult`, `Result`.
- **What it does:** the single entry point. Turns each node's type and params into capacity and base latency (via the registry), then runs demand → order → forward → success → latency, and aggregates per client and overall.
- **Concepts**
  - *Discriminated union:* `ModelNode` is `client | api | sql`, each with its own params. Checking `node.type` lets TypeScript know exactly which params exist, and the `switch` in `capacityOf` must handle every type.
  - *Demand-weighted aggregates:* overall success = Σ demand × success / Σ demand, per class and combined. A client sending 900 rps counts 9× more than one sending 100.
  - *null, not 100%:* with zero demand there is nothing to measure, so success and latency are `null`.
  - *Output guarantees tested:* input not mutated; output survives a JSON round-trip unchanged (which fails if any `Infinity`/`NaN` slipped in).
  - *Provisional registry:* API 250/500/1000 rps per instance (S/M/L), 5 ms; SQL 500/1000/2000 ops/s, 10 ms. Round placeholders until the defaults decision.
- **Two test corrections, both verified by re-deriving from the decisions (not by copying engine output):**
  1. `100 × (1 − 0.8)` is `19.999…96` in floating point, so an exact `toEqual(20)` was wrong. It now uses `toBeCloseTo`. The engine correctly doesn't round.
  2. My hand calculation for the overloaded case said 522 ms; the engine said 262 ms. Re-deriving with D4: half the client's requests are dropped at the API and fail fast, so `L' = 0.5 × 521 + 0.5 × 1 = 261`, plus 1 ms hop = **262**. The engine was right; the hand calculation had skipped the D4 fast-fail term for the client → API call.

### M1 result
58 tests across 7 files, typecheck clean. The engine analyses `Client → API → SQL DB` end-to-end: demand, overload, success, latency and aggregates.
**Known gaps (by design, M2):** no input validation; cycles silently skipped; all shares = 0 gives `NaN`; only `ok` status.

---

## M2: Validation and contract

Goal: `analyze()` accepts untrusted input safely and returns `invalid` / `incomplete` / `ok` (D6, D11).

**Planned steps**
1. ✅ Cycle extraction with DFS (D6)
2. ✅ Schema and field validation, stages 1–2 (D11), using Zod (D12a)
3. ✅ Structural validation, stage 3: references, duplicates, cycles, edge-direction rules, all-shares-zero
4. ✅ Incomplete notices: empty canvas, no clients, client without edges, unreachable nodes
5. ✅ Wire statuses into `analyze()` + null-with-status outputs, then commit M2

### Step 1: Cycle extraction (D6) ✅
- **File:** `src/engine/cycle.ts`, tests in `cycle.test.ts` (8 passing). `byId` is now exported from `order.ts` and reused.
- **What it does:** given the nodes Kahn's algorithm couldn't process, finds one real loop (its nodes and edges, in order) for the canvas to highlight.
- **Concepts**
  - *Why Kahn alone isn't enough:* Kahn's leftovers mix loop members with nodes merely stuck behind the loop. Highlighting all of them would point students at the wrong edges.
  - *Three-colour DFS:* each node is unvisited, "visiting" (on the current path), or "done". Following an edge into a "visiting" node means the path has looped back on itself; the stretch of the path from that node onward is the cycle.
  - *Why "done" matters:* a node fully explored without finding a loop is never explored again. That keeps the search linear and stops downstream nodes (like D behind B ⇄ C) from being misreported.
  - *Determinism:* start nodes and outgoing edges are tried in ascending id order, so the same loop is always reported, whatever the drawing order.

### Step 2: Schema validation with Zod (D11, D12a) ✅
- **Files:** `src/engine/schema.ts`, tests in `schema.test.ts` (19 passing). Decision recorded as D12a in `docs/DECISIONS.md`. New dependency: `zod` 4.
- **What it does:** checks untrusted input (imports, localStorage, later LLM output) at runtime: shape, field types and ranges. It returns the elements that passed plus a list of errors with stable codes (`INVALID_FIELD`, `UNKNOWN_COMPONENT_TYPE`).
- **Concepts**
  - *Why TypeScript isn't enough:* types vanish when the code runs. A JSON file can contain `"readRatio": "0.8"` and TypeScript never sees it. Runtime validation is the trust boundary.
  - *Schema as the single source:* `ModelNode`, `Edge`, `Settings` and so on are now *inferred* from the Zod schemas (`z.infer`), so a type and its runtime check can never disagree.
  - *Collect all, independently:* settings, each node and each edge are validated separately. One broken node doesn't hide errors elsewhere, and valid elements continue to stage 3.
  - *Finite numbers for free:* in Zod 4, `z.number()` rejects `NaN` and `±Infinity`, which closes the M1 "NaN" gap at the boundary.
  - *Own codes, not Zod's:* Zod's messages are kept for humans, but codes are the engine's own, so upgrading Zod can't break the UI or tests.
  - *Unknown keys are stripped,* so UI-only fields never break analysis.

### Step 3: Structural validation (D11 stage 3) ✅
- **File:** `src/engine/structure.ts`, tests in `structure.test.ts` (11 passing). `SchemaResult` gained `knownNodeIds`; `Issue.code` gained six codes.
- **What it does:** graph-level rules that need several elements at once: `DUPLICATE_ID`, `DANGLING_EDGE`, `EDGE_INTO_CLIENT`, `EDGE_OUT_OF_STORE`, `CYCLE` (via steps 3 of M1 and 1 of M2), `ALL_SHARES_ZERO`.
- **Concepts**
  - *No cascades:* an edge to a node that *exists but failed* the schema is skipped silently; only an edge to a node that doesn't exist at all is "dangling". `knownNodeIds` (every id seen, valid or not) makes that distinction possible. One mistake ⇒ one error.
  - *Duplicates are excluded:* nodes with a duplicated id can't be trusted in a graph (which one does an edge mean?), so they sit out the graph checks after being reported.
  - *Errors vs. warnings:* edge-into-client and edge-out-of-DB are **errors** because the engine has no rule for them (D11). "Unrealistic but computable" connections (like Client → DB) will be **warnings** later.
  - *ALL_SHARES_ZERO closes the M1 `NaN` gap:* with users > 0 and every share 0, there's no way to split users, so it's rejected before demand is computed. With 0 users it's fine (nothing to split).

### Step 4: Completeness notices (D11) ✅
- **File:** `src/engine/completeness.ts`, tests in `completeness.test.ts` (7 passing). Four new codes: `EMPTY_CANVAS`, `NO_CLIENTS`, `CLIENT_NOT_CONNECTED`, `UNREACHABLE_NODE`.
- **What it does:** for a *valid* model, explains why parts of the design receive no traffic. These are notices, not errors: analysis still runs and the status will be `incomplete`.
- **Concepts**
  - *Incomplete ≠ invalid:* a half-built canvas is the normal state while a student works. Blocking analysis would make the tool useless mid-design; explaining the gaps keeps it helpful.
  - *Breadth-first search (BFS):* start from all clients at once, follow edges outward, and mark every node reached. Whatever is never marked is unreachable. One search handles any number of clients.
  - *No noise:* an empty canvas gets one notice, not three. With no clients, "unreachable" isn't repeated for every node, because the "add a client" notice already says it. Unreachable nodes are grouped into one notice.

### Step 5: Statuses wired into `analyze()` (D11) ✅
- **Files:** `analyze.ts` (now takes `unknown`), `types.ts`, plus status fields in `accept.ts` and `latency.ts`. 12 new contract tests in `analyze.test.ts`.
- **What it does:** `analyze()` validates first (stages 1–3). Any error ⇒ `{ status: "invalid", errors }` and no analysis. Otherwise it runs, attaches completeness notices, and returns `incomplete` (notices present) or `ok`.
- **Null with a reason (D11):**
  - node `status: "idle" | "active" | "down"` explains `offeredLoad: null` (down with traffic);
  - latency `percentileStatus: "stable" | "saturated" | "down"` explains `p50Ms`/`p95Ms: null`;
  - outcome `status: "ok" | "noDemand"` explains null success/latency.
- **Concepts**
  - *Discriminated union result:* `Result = InvalidResult | AnalysisResult`. Code must check `status` before touching `nodes`, so the UI can't accidentally render results for an invalid graph.
  - *Trust boundary in one place:* `analyze(input: unknown)` is the only door. Inside, `run()` can assume a valid, acyclic model, which keeps the maths code free of defensive checks.
  - *Contract tests:* garbage input never throws; shuffled input gives identical output; layout fields never change results; invalid results contain no partial analysis.

### M2 result
116 tests across 11 files, typecheck clean. The engine now accepts untrusted input safely: every detectable error is reported once, half-built canvases still analyse, and every `null` carries a reason.
**Deferred to later milestones (by design):** LB routing errors and edge routing statuses (M3), warnings list stays empty until features produce warnings (saturation, double-count, hidden bottleneck), `SavedDocument.version` check (M14).

---

## M3: Fan-out and load balancer

Goal: multiple outgoing edges, the `carries` filter and per-class LB splitting (D1, D5, D13).

**Decisions made at the start of M3 (recorded as D13):**
- LB routing errors are checked by a traffic-independent "can this class reach this LB?" pass, so they never flicker with the users slider.
- An LB with no outgoing edges gets a notice (`LB_NO_TARGETS`) and fails what it receives, instead of falsely reporting 100% success.

**Planned steps**
1. ✅ LB component, `carries` field, effective ratios
2. ✅ Forward pass on effective ratios + edge routing statuses
3. ✅ LB success rule (weighted average) + latency on effective ratios
4. ✅ LB validation (D13) + `LB_NO_TARGETS`
5. ✅ End-to-end golden tests, docs, commit M3

### Step 1: Effective ratios (D1, D5) ✅
- **Files:** `src/engine/effective.ts`, tests in `effective.test.ts` (8 passing). `schema.ts` gained the `lb` node type and `carries` (default `"both"`); `registry.ts` gained a provisional LB (5k/10k/20k rps per instance, 1 ms).
- **What it does:** turns each edge's *configured* ratio into an *effective* ratio per class. It's computed once, and every pass (forward, success, latency) will use it.
- **Concepts**
  - *Configured vs effective:* the user sets weights (2, 1, 1); the engine derives shares (½, ¼, ¼). Only the configured value is stored, so there's no derived state to drift.
  - *One rule, three cases:* filtered class ⇒ 0; LB ⇒ weight ÷ total weight for that class; anything else ⇒ the ratio itself (fan-out).
  - *Per-class normalisation:* if one LB target only takes reads, writes are spread over the others. Each class is split over the edges that carry it.
  - *Zero-weight guard:* an LB with no carrier for a class gives 0, not `NaN`. Validation (step 4) decides whether that's an error.

### Step 2: Forward pass on effective ratios (D1, D5, D11) ✅
- **Files:** `forward.ts` (new `ratios` parameter), `types.ts` (`EdgeResult`, `EdgeStatus`), `analyze.ts`, plus `test-helpers.ts` shared by three test files. 5 new tests in `forward.test.ts`.
- **What it does:** traffic on each edge is now `accepted × effectiveRatio` per class, so LB splits and `carries` filters take effect. Each edge reports its traffic, effective ratio and a per-class status.
- **Edge status, per class:** `filtered` (the edge doesn't carry this class), `active` (traffic > 0), `idle` (carried but nothing flows, e.g. 0 users). `targetDown` arrives with health checks in M8.
- **Concepts**
  - *Status per class, not per edge:* a reads-only edge is "active" for reads and "filtered" for writes at the same time; one status per edge couldn't say that.
  - *Shared test helper:* three test files needed the same "effective ratios for a test graph" setup, so it lives in `test-helpers.ts` instead of being copied.
- **Known inconsistency until step 3:** success and latency still read the *configured* ratio. *(Fixed in step 3.)*

### Step 3: LB success and latency (D2, D4, D13) ✅
- **Files:** `success.ts`, `latency.ts` (both now read effective ratios from the forward pass and take the set of LB ids), `analyze.ts`. 6 new tests.
- **What it does:** all three passes now agree on effective ratios. LBs get their own success rule, and the D13 "no targets" behaviour falls out of the maths.
- **Concepts**
  - *Fan-out multiplies, LB averages:* fan-out means a request makes every call, so all must succeed (`Π s^ratio`). An LB sends each request to *one* target, so success is the share-weighted average (`Σ share × s`). Two targets at ½ / ½ with success 1.0 and 0.6 ⇒ 0.8.
  - *Empty product vs empty sum:* with no outgoing edges, the fan-out product is 1 (a leaf succeeds) but the LB sum is 0 (traffic with nowhere to go fails). D13's rule needs no special case.
  - *Unrouted share fails fast:* for latency, an LB adds `(1 − Σ shares) × fastFailMs`. Normally Σ = 1 and this adds nothing; with no targets Σ = 0 and every request costs a fast failure.
  - *Filters keep classes apart:* a reads-only edge has write ratio 0, so `s^0 = 1` and `0 × L = 0`: write success and latency ignore it completely.

### Step 4: LB validation (D13) ✅
- **Files:** `structure.ts` (`LB_ROUTING_INVALID`), `completeness.ts` (`LB_NO_TARGETS`), `order.ts` (new shared `reachable()`). 7 new tests across three files.
- **What it does:** rejects LBs that a class can reach but can't route (no carrier, or all weights 0), and adds a notice for LBs with no targets.
- **Concepts**
  - *Reachability per class:* reads start at clients with `readRatio > 0`, writes at clients with `readRatio < 1`, then follow only edges that carry that class with ratio > 0. `totalUsers`, shares and capacities are ignored, so the result depends on the drawing alone (D13).
  - *Why that matters:* "writes reach this LB" is the same answer at 0 users and at 10M, so the error doesn't flicker as the slider moves.
  - *Upstream filters count:* if an earlier edge only carries reads, writes never reach the LB, and a reads-only LB is valid. One test covers that.
  - *Refactor on second use:* completeness (step 4 of M2) and LB validation both needed breadth-first search, so it became one `reachable(starts, edges, follow)` helper. The `follow` predicate is what makes the per-class version possible.

### Step 5: End-to-end scenarios ✅
- **File:** `src/engine/scenarios.test.ts` (4 passing). Every expected number was hand-calculated from the decisions before running, and all matched on the first run.
- **Scenarios**
  - *Classic 3-tier, APIs undersized:* 3,000 rps into 3 APIs of 500 rps ⇒ each drops half; success 0.5; latency ≈ 274 ms, flagged unreliable.
  - *Same, APIs scaled ×3:* APIs are fine, but now the DB is at 150% ⇒ success ⅔; latency ≈ 686 ms. **Scaling one tier moves the bottleneck to the next**, which is the core lesson the product teaches, and the engine shows it.
  - *Per-class routing:* LB sends reads to a read pool and writes to a write API; edge statuses show `filtered` / `active`.
  - *Broken write route:* removing every write carrier from the LB makes the drawing invalid (D13).

### M3 result
146 tests across 13 files, typecheck clean. Roadmap acceptance for M3 is covered: D1 routing (pass-through, multiplier, independent fan-out, even/weighted LB, accepted-not-offered, ratio validation), D5 `carries` + per-class LB + missing-carrier error, D2 fan-out and LB success, D4 fan-out and LB latency. The cache routing test from D1 moves to M4 with the cache itself.

---

## M4: Cache

Goal: hit rate on reads, write-through cost, cache-aside via a miss edge, double-count warning (D1, D5, D14).

**Decision made at the start of M4 (recorded as D14):** a cache with no read route behind it gets a notice (`CACHE_NO_ORIGIN`) and its misses fail; hits still succeed. Mirrors D13 for LBs.

**Planned steps**
1. ✅ Cache component + miss ratios
2. ✅ Cache success and latency rules (incl. D14)
3. ✅ `CACHE_NO_ORIGIN` notice + double-count warning
4. ✅ Inline vs cache-aside goldens, docs, commit M4

### Step 1: Cache component and miss ratios (D1, D5) ✅
- **Files:** `schema.ts` (`cache` type with `hitRate ∈ [0, 1]`), `registry.ts` (provisional 25k/50k/100k ops/s per instance, 0.5 ms), `effective.ts`, `analyze.ts`, `test-helpers.ts` (`nodesFor`). 4 new tests.
- **What it does:** a cache's outgoing edges carry reads × (1 − hitRate) (only misses continue) and writes unchanged.
- **Concepts**
  - *Hit rate lives in the effective ratio:* the forward pass, which already multiplies by effective ratios, needs no change to model caching.
  - *Writes still cost the cache:* everything that arrives (reads + writes) counts against cache capacity (write-through, D5). In the D1 example the cache handles all 100 ops/s while the DB sees only 8 reads + 20 writes.

### Test fix: `it.each` with an empty array
- **Found in:** the watch output listed "garbage input (undefined)" twice.
- **Cause:** `it.each([..., [], ...])` spreads each *array* entry into arguments, so `[]` became "no argument" and silently re-tested `undefined`. The empty-array case was never actually tested. Same bug in `schema.test.ts`.
- **Fix:** every case wrapped in its own array (`[[null], [undefined], [[]], ...]`), with a comment explaining why. Verified with the verbose reporter: titles now show `([])`.
- **Lesson:** a test whose title prints a different value than intended is a test of something else. Duplicate titles are worth investigating.

### Step 2: Cache success and latency (D2, D4, D14) ✅
- **Files:** `success.ts` (`missRoute`), `latency.ts`, `analyze.ts` (passes hit rates), `effective.ts` (new shared `routesClass`). 5 new tests.
- **What it does:** read success through a cache is `hit + (1 − hit) × miss-path success`; a cache with no read route (D14) makes that miss term 0. Latency already got `(1 − hit)` from the effective ratio; D14 adds `(1 − hit) × fastFailMs` for caches with no origin.
- **Concepts**
  - *Why not reuse the fan-out formula:* fan-out with ratio 0.1 would give `0.5^0.1 ≈ 0.93`, as if every read made a tenth of a DB call. Reality is a mixture: 90% of reads never touch the DB (always succeed), 10% do (succeed with 0.5). Mixture ⇒ `0.9 + 0.1 × 0.5 = 0.95`.
  - *Configured ratio on the miss path:* once a read misses, it makes its calls in full, so the miss route uses the configured ratio, not the (1 − hit)-scaled one.
  - *Shared definition:* "an edge that can move class k" (carries it, ratio > 0) was written three times (LB validation, cache success, cache latency), so it became one exported `routesClass`.

### Step 3: Cache notice and first warning (D5, D14) ✅
- **Files:** `completeness.ts` (`CACHE_NO_ORIGIN`), new `warnings.ts` (`DOUBLE_COUNT_READS`), `analyze.ts` (fills `warnings`). 5 new tests.
- **What it does:** flags caches with no origin (a notice, so the status is `incomplete`), and warns when reads reach a database both directly and through a cache in front of it.
- **Concepts**
  - *Three severities, three meanings:* **error** = can't compute (analysis blocked); **notice** = unfinished design (analysis runs, status `incomplete`); **warning** = finished but probably wrong (analysis runs, status unaffected).
  - *The double-count trap:* drawing API → Cache, Cache → DB and API → DB (carrying both) sends every read to the DB directly **and** each miss again: the DB sees 110% of reads. The fix the warning suggests (`carries: writes` on the direct edge) is exactly the cache-aside pattern.
  - *It's a hint, not a rule:* some designs genuinely read both (e.g. bypassing the cache for strongly consistent reads), so it can't be an error.

### Step 4: Caching scenarios (D5) ✅
- **File:** `scenarios.test.ts` (5 new scenarios). Expected values hand-derived and arithmetic double-checked before running.
- **Scenarios** (1,000 rps, 80% reads, cache hit rate 90%):
  | Design | Cache load | DB load | Read latency | Write latency |
  |---|---|---|---|---|
  | No cache | — | 1,000 (100%, saturated) | unreliable | unreliable |
  | Inline cache | 1,000 | 280 (28%) | 18.999 ms | 32.399 ms |
  | Cache-aside | 800 | 280 (28%) | 18.997 ms | 30.889 ms |
  | Direct edge drawn as "both" | 1,000 | 1,080 (reads double-counted) | — | — + `DOUBLE_COUNT_READS` |
- **What it teaches:** the cache takes the DB from saturated to 28%. Inline and cache-aside put the same load on the DB; cache-aside spares the cache the writes and saves writes a hop (~1.5 ms).
- **One test correction:** `1000 × (1 − 0.8)` is `199.999…` in floating point; an exact `toEqual(200)` was replaced by `toBeCloseTo`. Same lesson as M1 step 7: never compare computed floats exactly.

### M4 result
165 tests across 14 files, typecheck clean. Roadmap acceptance for M4 is covered: D1 cache routing, D5 inline / cache-aside / double-count lint, D2 and D4 cache rules, and D14's no-origin behaviour.

---

## M5: Queue and worker

Goal: a request publishes to a queue synchronously; workers consume asynchronously, so worker trouble never reaches the user (D2, D4, D15).

**Decision made at the start of M5 (recorded as D15):**
- *Competing consumers:* a queue splits messages between its workers by weight, like an LB (3 workers ⇒ ⅓ each, not 3×). `QUEUE_ROUTING_INVALID` (error) if a class reaches the queue but no consumer carries it.
- *Backlog, not failure:* overloaded workers give a warning `QUEUE_BACKLOG` ("backlog growing at X msg/s", X = offered − capacity). The publisher's success is unaffected.
- *No consumers:* a queue with no outgoing edges gets a notice `QUEUE_NO_CONSUMERS`; publishing still succeeds.

**Planned steps**
1. ✅ Queue and worker components, queue split ratios
2. ✅ Async success and latency (queue edges excluded from the publisher's success, latency and unreliable flag)
3. ✅ `QUEUE_BACKLOG` warning, `QUEUE_NO_CONSUMERS` notice, `QUEUE_ROUTING_INVALID` error
4. ✅ Scenarios, docs, commit M5

### Step 1: Queue and worker components (D15) ✅
- **Files:** `schema.ts` (`queue`, `worker`: instances + size), `registry.ts` (provisional: queue 5k/10k/20k msg/s, 5 ms; worker 50/100/200 jobs/s, 50 ms), `analyze.ts` (`capacityOf`), `types.ts` (`Roles`), `effective.ts` (`rolesOf`; split for LBs **and** queues), `success.ts` / `latency.ts` (take `Roles`), `test-helpers.ts` (`RoleSpec`). 2 new tests.
- **What it does:** a queue's outgoing edges are normalised per class like an LB's, so 90 msg/s into a queue with 3 workers gives each worker 30, not 90.
- **Concepts**
  - *Fan-out vs competing consumers:* an API calling three services sends each request to all three (fan-out). A queue hands each message to exactly one worker. Same picture on the canvas, opposite maths, so the node type decides.
  - *One "roles" object:* the backward passes were each taking a growing list of special node sets (LBs, caches, now queues). They now take one `Roles` value derived once from the model; adding queues changed no pass signatures.
  - *Behaviour-neutral refactor first:* the `Roles` change was made and run green (165 tests) before any queue behaviour was added, so a later failure can only come from the new code.
- **Not yet:** queue → worker edges are still treated as synchronous in success and latency (step 2).

### Step 2: Async success and latency (D2, D4, D15) ✅
- **Files:** `success.ts`, `latency.ts` (one line each: a queue's outgoing edges are skipped). 7 new tests.
- **What it does:** a queue's success is `1 − d_queue` and its latency is `W_queue` (the publish acknowledgement). Workers behind it can be slow, overloaded or failing without changing the publisher's success, latency or unreliable flag.
- **Concepts**
  - *Sync vs async:* the user waits for "message accepted", not for the work to be done. So only the queue's own drop (a rejected publish) reaches the user; a dropped job becomes backlog (step 3 warns about it).
  - *Same mechanism as a leaf:* skipping the consume edges makes a queue look like a leaf to the backward passes: empty product ⇒ route 1, no downstream latency. No new formula needed.
  - *The worker still has its own results:* worker success, saturation and drop fraction are still computed; they just don't flow upstream.
- **Tests:** publish rejected ⇒ 0.9 regardless of workers; worker dropping 50% ⇒ upstream 1; no consumers ⇒ 1; API fan-out to DB + queue ignores the worker; `L_queue = 5`, client `1 + 5 = 6`; worker S 50 → 500 leaves the client unchanged; worker at 200% is saturated but the client is not unreliable.
- **Result:** 174 tests, typecheck clean. The no-consumers test passed before the change (an empty product is already 1); the other 6 went red → green.

### Step 3: Queue validation, notice and backlog warning (D15) ✅
- **Files:** `types.ts` (3 codes), `structure.ts` (`unroutableLbs` → `unroutableSplitters`), `completeness.ts`, `warnings.ts` (new `backlogWarnings`), `analyze.ts`. 7 new tests.
- **What it does**
  | Code | Severity | When |
  |---|---|---|
  | `QUEUE_ROUTING_INVALID` | error | a class can reach a queue, the queue has consumers, but none carries that class |
  | `QUEUE_NO_CONSUMERS` | notice | a queue has no outgoing edges: publishes succeed, but the work is never done |
  | `QUEUE_BACKLOG` | warning | a queue's consumer drops messages: "backlog growing at X msg/s", X = offered − capacity |
- **Concepts**
  - *One rule, two codes:* LBs and queues are both splitters, so the D13 reachability check now covers both and only picks the code by node type. Separate codes let the UI explain each in its own words.
  - *The first traffic-dependent warning:* `DOUBLE_COUNT_READS` looks only at the drawing; backlog depends on load, so `backlogWarnings` runs after the forward pass on the nodes' results.
  - *X from results already computed:* dropped rate = offered × d = offered − capacity. No capacity needs to be passed in, and the worker's node result shows the same number.
  - *Status stays `ok`:* the design is finished and users are fine; it just won't keep up. That is exactly what a warning means (M4 step 3).
- **Scope note:** the warning applies to any node a queue sends to (usually a worker), not to nodes further down a worker's own synchronous calls.
- **Result:** 181 tests, typecheck clean. 3 new tests red → green; the 4 "no false alarm" tests passed from the start.

### Step 4: Queue scenarios (D15) ✅
- **File:** `scenarios.test.ts` (4 new scenarios). Expected values hand-derived and the arithmetic checked before running.
- **Scenario:** sign-up sends a welcome email. 300 rps (240 r / 60 w): client → API → DB, and API → queue (writes only) → workers (50 jobs/s each).
  | Design | Worker load | Warning / notice | User success | Write latency |
  |---|---|---|---|---|
  | 1 worker | 60 / 50 (120%, saturated) | `QUEUE_BACKLOG` 10.0 msg/s | 1 | 34.8159 ms |
  | 1 worker × 2 instances | 60 / 100 (60%) | none | 1 | 34.8159 ms |
  | 3 workers | 20 each | none | 1 | 34.8159 ms |
  | no workers | — | `QUEUE_NO_CONSUMERS` | 1 | 34.8159 ms |
- **What it teaches:** write latency is identical in every row. The user only waits for the publish (`1 + 5.03 ms`); whether the email is sent on time is a separate question, answered by the backlog warning.
- **One test correction:** `300 × 0.2` is `59.99…` in floating point; an exact `toEqual` on the queue's offered load became `toBeCloseTo`. Third time this lesson came up (M1 step 7, M4 step 4).

### M5 result
185 tests across 14 files, typecheck clean. Roadmap acceptance for M5 is covered: D2 queue publish rejection and async isolation, D4 queue latency (`W_queue` only), and every D15 test (competing consumers, backlog, no consumers, routing error).

---

## M6: SQL replicas

Goal: a SQL node with a primary and an optional replica pool; replication from accepted writes; replication pressure (D5c, D16).

**Decision made at the start of M6 (recorded as D16):**
- *Per-class drop:* every node gets `classDrop` (reads, writes). Equal for ordinary nodes; for SQL with replicas, reads use the replica pool's drop and writes the primary's. Success and latency read `classDrop[k]`, so they need no SQL special case.
- *Result shape:* SQL results gain `pools.primary` and `pools.replicas` (null when R = 0). Top-level offered/accepted are user traffic; load figures come from the busier pool.
- *Replication pressure* is a warning (`REPLICATION_PRESSURE`, "falling behind by X writes/s"), like `QUEUE_BACKLOG`.
- *"Primary down" goldens* move to M8 (they need failure injection).

**Planned steps**
1. ✅ `classDrop` refactor (behaviour-neutral)
2. ✅ SQL schema (`readReplicas`, `replicationCost`) and two-pool forward pass
3. ✅ Per-pool latency and success, `pools` result, `REPLICATION_PRESSURE`
4. ✅ D5 goldens, scenarios, docs, commit M6

### Step 1: Per-class drop (D16a) ✅
- **Files:** `types.ts` (`NodeFlow.classDrop`), `forward.ts` (sets it to `dropFraction` for both classes), `success.ts` and `latency.ts` (read `classDrop[k]` instead of `dropFraction`). 1 new test, 1 test updated.
- **What it does:** nothing visible yet. It moves "how much of this node's traffic fails" from one number to one number per class, so a SQL node can later fail writes (primary) and reads (replicas) at different rates without the backward passes knowing about SQL.
- **Concepts**
  - *Generalise the data, not the code:* instead of `if (sql) …` in two passes, every node carries per-class drops; ordinary nodes just have equal values. The formulas were already per class, so they only changed which number they read.
  - *Behaviour-neutral refactor first (again):* all 185 previous tests pass unchanged except one.
- **The one test change:** "zero demand ⇒ every node idle" compares the node's whole result object, so it now also expects `classDrop: { reads: 0, writes: 0 }`. That's the D16 contract adding a field; no value changed.
- **Result:** 186 tests, typecheck clean.

### Step 2: SQL schema and two-pool acceptance (D5c, D16) ✅
- **Files:** `schema.ts` (`readReplicas` int ≥ 0, default 0; `replicationCost` ≥ 0, default 1), new `sql.ts` (`sqlAccept`), `types.ts` (`PoolFlow`, `SqlPools`, `NodeFlow.pools`), `forward.ts` (SQL nodes use `sqlAccept`), `analyze.ts` (passes SQL params). 14 new tests (8 two-pool, 5 schema, 1 end-to-end).
- **What it does**
  - R = 0: the primary serves everything, exactly as before; `pools.replicas = null`.
  - R > 0: primary offered = writes (1 instance); replica pool offered = reads + accepted writes × cost × R (R instances). Replication appears as the replica pool's `offered.writes`.
  - `classDrop.reads` = replica pool's drop, `classDrop.writes` = primary's drop, so step 1's passes already give per-class success.
  - Top level: user traffic only; status and load come from the busier pool (tie ⇒ primary).
- **Concepts**
  - *Only accepted writes replicate:* a primary accepting 500 of 1000 writes causes 500 × R replication, not 1000 × R. Rejected writes never happened.
  - *Replicas pay for writes too:* every replica applies every write, so adding replicas adds read capacity *and* replication load. With R = 2 and 200 writes, the replica pool spends 400 ops/s just staying current.
  - *Binding pool:* a node's headline load is that of whichever pool runs out first, which is what a student needs to see and what D10's bottleneck ranking will compare.
- **Defaults keep old models valid:** a saved SQL node with only `size` still parses (R = 0, cost 1). Typed test models had to spell out the new fields because TypeScript sees the schema's *output* type.
- **One test correction:** `100 × 0.2` is `19.99…`; an exact compare in the new end-to-end test became `toBeCloseTo`.
- **Result:** 200 tests, typecheck clean.

### Step 3: Per-pool latency, pool results, replication pressure (D16) ✅
- **Files:** `latency.ts` (new `queueing()` helper; per-class base latency from the right pool), `types.ts` (`Queueing`, `PoolResult`, `NodeLatency.pools`, `NodeResult.pools`, code `REPLICATION_PRESSURE`), `analyze.ts` (merges each pool's traffic and latency), `warnings.ts` (`replicationWarnings`). 4 new end-to-end tests.
- **What it does**
  - Each pool gets its own M/M/1 time. Reads start from the replica pool's `W` (or the primary's when R = 0), writes from the primary's. Same for the unreliable flag.
  - A SQL result's `pools.primary` / `pools.replicas` now hold traffic **and** latency (`meanMs`, `p50Ms`, `p95Ms`, `percentileStatus`, `saturated`). Top-level latency is the binding pool's, which falls out for free because the top-level utilization already is.
  - `REPLICATION_PRESSURE` warning when replication is dropped: "falling behind by X writes/s".
- **Golden results** (client → db directly, sql M = 1000 ops/s, 10 ms, hop 1 ms):
  | Case | Write success | Read success | Write latency | Read latency | Warning |
  |---|---|---|---|---|---|
  | R = 2, 800 r / 200 w | 1 | 1 | 13.5 ms | 26 ms | — |
  | Primary at 160% (R = 2, cost 0.5) | 0.625 | 1 | 626.375 ms (unreliable) | 34.33 ms | — |
  | Replicas at 110% (R = 1) | 1 | 10/11 | 13.5 ms | 910.18 ms (unreliable) | 18.2 writes/s |
- **Concepts**
  - *Two numbers, two experiences:* with replicas, a busy primary hurts only writers and busy replicas only readers. That's the whole point of read replicas, and now visible per class.
  - *A full primary fills every replica (cost 1):* each replica must apply the primary's accepted writes. If the primary runs at capacity C, each replica receives C of replication: no room left for reads. That's why the overloaded-primary case uses cost 0.5.
  - *Advice that's always true:* the warning first said "add replicas", but every new replica also has to apply every write. If replication alone fills one replica, adding more never helps. It now suggests a bigger size or moving reads to a cache.
  - *Refactor by extraction:* the M/M/1 formula moved into `queueing()`, used once per node and once per pool; ordinary nodes are unchanged.
- **Result:** 204 tests, typecheck clean. 4 new tests red → green; no existing test changed.

### Step 4: Replica scenarios (D5c, D16) ✅
- **File:** `scenarios.test.ts` (2 new scenarios on the classic 3-tier). Expected values hand-derived and checked before running.
- **Scenario:** 3,000 rps (2,400 r / 600 w) through LB → 3 APIs (3 instances each) → one SQL DB (L = 2,000 ops/s per instance). Without replicas the DB was at 150% and a third of requests failed (M3).
  | Design | Primary | Replica pool | Read success | Write success | Warning |
  |---|---|---|---|---|---|
  | No replicas | 3,000 / 2,000 (150%) | — | 2/3 | 2/3 | — |
  | 1 replica | 600 / 2,000 (30%) | 3,000 / 2,000 (150%) | 2/3 | 1 | `REPLICATION_PRESSURE` 200.0 writes/s |
  | 3 replicas | 600 / 2,000 (30%) | 4,200 / 6,000 (70%) | 1 | 1 | — |
- **What it teaches:** one replica only moves the problem: it must take all the reads *and* apply all 600 writes. Three replicas share the reads while each still applies every write (3 × 600 = 1,800 of the pool's 6,000). With 3 replicas reads take 52.76 ms and writes 33.71 ms.
- **D5 goldens:** every SQL golden is covered in `sql.test.ts` except "primary down" (moved to M8, D16d). NoSQL arrives in M7.
- **Note:** these scenarios passed on first run. They check how the finished parts combine, so there was no red phase; the hand calculations were done before running.

### M6 result
206 tests across 15 files, typecheck clean. Roadmap acceptance for M6 is covered: D5 SQL goldens (two-pool model, replication from accepted writes, replica saturation) and all D16 tests (per-class drop, pool results, binding pool, `REPLICATION_PRESSURE`).

---

## M7: NoSQL store and DNS resolver

Goal: an evenly sharded NoSQL store, and DNS as a transparent resolver (D5d, D7, D17).

**Decision made at the start of M7 (recorded as D17):**
- *DNS output:* unlimited capacity like a client: load 0, utilization 0, W = 0. "n/a" is a UI label by type.
- *DNS with several targets splits like an LB* (DNS round-robin, multi-region). Own codes `DNS_ROUTING_INVALID` (error) and `DNS_NO_TARGETS` (notice).
- *The hop into DNS is free;* the hop out costs `hopMs`.
- *Types* `dns` and `nosql`; NoSQL is a leaf.

**Planned steps**
1. ✅ NoSQL component
2. ✅ DNS pass-through (unlimited capacity, W = 0, free hop)
3. ✅ DNS with several targets: split, `DNS_ROUTING_INVALID`, `DNS_NO_TARGETS`
4. ✅ D5d / D7 goldens, docs, commit M7

### Step 1: NoSQL store (D5d, D17d) ✅
- **Files:** `schema.ts` (`nosql`: instances + size), `registry.ts` (provisional 2,000 / 4,000 / 8,000 ops/s per instance, 5 ms), `analyze.ts` (`capacityOf`), `structure.ts` (edges out of NoSQL ⇒ `EDGE_OUT_OF_STORE`). 2 new tests.
- **What it does:** a NoSQL store with N instances has N × per-instance capacity: 3 × S = 6,000 ops/s, so 3,000 ops/s gives offered load 0.5 and W = 5 / 0.5 = 10 ms.
- **Concepts**
  - *Why NoSQL scales by instances but SQL doesn't:* SQL keeps one primary for writes (add replicas for reads, M6); a sharded NoSQL store spreads keys across instances, so every instance adds capacity for reads and writes alike.
  - *Educational approximation (D5d):* keys spread evenly, no hot partitions, no replication cost. A real hot key would overload one shard while the others idle.
  - *Leaf like SQL:* a database answers requests, it doesn't call other services.
- **Result:** 208 tests, typecheck clean. Both tests red → green.

### Step 2: DNS pass-through (D7, D17a, D17c) ✅
- **Files:** `schema.ts` (`dns`, no params), `types.ts` + `effective.ts` (`Roles.dnsIds`), `analyze.ts` (capacity ∞ internally, W = 0), `latency.ts` (edges into DNS cost 0), `test-helpers.ts` (`dns` in `RoleSpec`). 2 new tests.
- **What it does:** traffic passes through DNS unchanged, DNS never drops or waits, and only the hop *out* of DNS is paid: Client → DNS → API (W = 5) costs 1 + 5 = 6 ms, as D7 requires.
- **Concepts**
  - *Why DNS is "transparent":* a browser looks up the address once and caches it; the request then goes straight to the server. So DNS adds no per-request wait or capacity limit, but it's still on the path, which is why killing it (M8) breaks everything behind it.
  - *Same trick as clients:* unlimited capacity inside the engine shows as load 0 and utilization 0, never ∞ (D11). "n/a" is for the UI to say.
  - *Forwarded rps is app demand, not DNS queries* (D7): real lookup volume depends on TTL and caching.
- **One test tolerance fix:** the API stand-in (capacity 10⁹, 100 rps) has W = 5.0000005, so a 6-decimal comparison was stricter than the setup; it now uses 4 decimals.
- **Result:** 210 tests, typecheck clean. Both tests red → green.

### Step 3: DNS with several targets (D17b) ✅
- **Files:** `effective.ts` (`rolesOf` puts DNS in `lbIds`), `types.ts` (2 codes; `lbIds` documented as "LB-style splitters"), `structure.ts` (`unroutableSplitters` covers `lb`, `dns`, `queue`), `completeness.ts` (`DNS_NO_TARGETS`). 7 new tests.
- **What it does:** DNS → LB-east + LB-west sends half to each, not all to both. Success is the weighted sum of its targets; a DNS with no targets fails everything fast; a class that reaches a DNS with no target carrying it is `DNS_ROUTING_INVALID`.
- **Concepts**
  - *Reuse by role, not by copy:* DNS behaves exactly like an LB for routing, success and latency, so it joins the LB role in `rolesOf`. Not one line of the forward, success or latency passes changed.
  - *DNS round-robin in real life:* a DNS name with several A records hands out different addresses to different clients, which spreads load. Unlike an LB it doesn't notice a dead server (no health checks, D17b), which M8 will make visible.
  - *One check, three codes:* the reachability rule now covers LBs, DNS and queues; each gets its own code so the UI can word it for that component.
- **One test fix before implementing:** in the "0.75" test each target receives 25 rps, so a capacity of 25 dropped nothing; it's now 12.5 (d = 0.5). Caught by re-checking the hand calculation, not by changing an expected value.
- **Note for M8:** `lbIds` now includes DNS. When health checks arrive they must apply to LBs only, so M8 needs an LB-only set.
- **Result:** 217 tests, typecheck clean. 6 new tests red → green; the "no targets isn't an error" test passed from the start.

### Step 4: Multi-region scenario (D7, D17, D5d) ✅
- **File:** `scenarios.test.ts` (2 new scenarios). Expected values hand-derived and checked before running.
- **Scenario:** 6,000 rps → DNS → LB-east / LB-west → API per region (8 × M = 4,000 rps) → one NoSQL store (2 × L = 16,000 ops/s).
  | DNS weights | East API | West API | Success | Latency |
  |---|---|---|---|---|
  | 1 : 1 | 3,000 (75%) | 3,000 (75%) | 1 | 32.43 ms |
  | 3 : 1 | 4,500 (112%, d = 1/9) | 1,500 (38%) | 0.9167 (unreliable) | — |
- **What it teaches:** DNS adds no time (the 32.43 ms is LB + API + NoSQL + three paid hops), but its weights decide where load lands. Uneven weights overload one region while the other idles, and DNS, unlike an LB, has no health checks to react.
- **Golden coverage:** D5d NoSQL capacity; D7 pass-through and latency; every D17 test. D7's kill, SPOF, bottleneck and scaling tests are in M8/M9.
- **Note:** these scenarios passed on first run (they combine finished parts); hand calculations were done before running.

### M7 result
219 tests across 15 files, typecheck clean. Roadmap acceptance for M7 is covered: D5d NoSQL test, D7 tests within M7's scope, all D17 tests. All 8 Phase 1a behaviours now exist (source, resolver, loadBalancer, compute, cache, queue, sqlStore, store).

---

## M8: Failure injection

Goal: break things on purpose and see what survives: kill nodes, kill a SQL primary, LB health checks (D9, D18).

**Decision made at the start of M8 (recorded as D18):**
- *Kill switches:* `killed` on every non-client node, `primaryKilled` on SQL; killed ⇒ capacity 0, parameters untouched.
- *Health checks for LBs only:* DNS keeps sending to dead targets (D17b), so the difference is visible.
- *Queues skip dead consumers* (workers pull); all dead ⇒ each reports its share as backlog.
- *`STALE_READS` warning* when a primary is killed and replicas keep serving reads.
- *Restore All* moves to the frontend (M12+), *cost unchanged* to M10.

**Planned steps**
1. ✅ Kill flags; killed ⇒ capacity 0 (incl. killed-DNS tests from M7)
2. ✅ SQL `primaryKilled` and `STALE_READS` (incl. primary-down tests from M6)
3. ✅ LB health checks (LBs only) and queues skipping dead consumers
4. ✅ D9 goldens, scenarios, docs, commit M8

### Step 1: Kill switches (D9a, D18a, D7) ✅
- **Files:** `schema.ts` (optional `killed` on every non-client node), `analyze.ts` (killed ⇒ capacity 0), new `failure.test.ts`. 7 new tests.
- **What it does:** a killed node keeps its settings but has capacity 0, so D2's "down" rules apply: d = 1, every request through it fails fast, offered load is `null` ("no capacity").
- **Covered here:** killed API; killed SQL node (both pools down, via per-instance capacity 0); killed DNS (clients behind it fail, a client calling the API directly is unaffected; latency = free hop + fastFail); kill then restore gives an identical result; `killed` on a client is ignored; a non-boolean `killed` is invalid.
- **Concepts**
  - *Failure is just capacity 0:* no new failure machinery. Everything downstream of "capacity 0" (drop 1, success 0, fast-fail latency, `down` status) was built in M1–M2 and simply applies.
  - *State next to config, not inside it:* `killed` sits beside `params`, so restoring is flipping one flag, never re-entering instances or sizes.
  - *Guard tests:* "killed: false" and "killed on a client" passed before the change (the key was stripped as unknown); they exist to stay green after it.
- **Result:** 226 tests, typecheck clean. 5 new tests red → green.

### Step 2: SQL primary killed and stale reads (D9a, D18a, D18d) ✅
- **Files:** `schema.ts` (optional `primaryKilled` on SQL), `sql.ts` (primary capacity 0 when killed), `analyze.ts` (passes the flag), `warnings.ts` (`replicationWarnings` → `replicaWarnings`, now also `STALE_READS`), `types.ts`. 5 new tests.
- **What it does**
  | Case | Write success | Read success | Replication | Warning |
  |---|---|---|---|---|
  | Primary killed, R = 2 | 0 | 1 | 0 | `STALE_READS` |
  | Primary killed, R = 0 | 0 | 0 | — | — |
  | Node killed (+ primaryKilled) | 0 | 0 | — | — |
- **Concepts**
  - *No automatic promotion (D5c, D9c):* real databases can promote a replica to primary after a failover delay. The model shows the moment before that: writes fail, reads continue on old data.
  - *Stale, not wrong:* replicas still answer, so read success stays 1; the warning says the answers stop changing. Success measures "got a response", not "got fresh data".
  - *Top level shows the broken pool:* the primary, down with writes arriving, has offered load `null` ("no capacity"), which counts as the most loaded, so the node's headline status is `down` even though reads succeed. `pools` shows which half is broken.
- **Result:** 231 tests, typecheck clean. 3 new tests red → green; the "node killed dominates" and "ignored on non-SQL" guards passed from the start.

### Step 3: LB health checks and dead consumers (D9b, D18b, D18c) ✅
- **Files:** `effective.ts` (`effectiveRatios` takes the set of down nodes), `analyze.ts` (down ⇔ capacity 0), `forward.ts` + `types.ts` (edge status `targetDown`), `warnings.ts` (backlog fix). 7 new tests.
- **What it does**
  | Splitter | Target killed | All targets killed |
  |---|---|---|
  | LB | its share goes to the live targets (per class) | everything fails fast at the LB |
  | Queue | live workers take its share (they pull) | configured split kept: each dead worker shows its share as backlog |
  | DNS | keeps its share; those requests fail | everything fails |
- **D9 goldens covered:** rerouting (API2 gets 100%, success 1); surviving target overload (167%, d 0.4, success 0.6); all targets down (success 0, latency = hop + LB W + fast-fail, no division by zero); per-class rerouting (reads move to the reads-only API, writes fail at the LB).
- **Concepts**
  - *Health checks only see direct targets* (D9b) and only "dead or alive": an overloaded API is still healthy and keeps its share, so cascades stay visible.
  - *LB vs DNS, side by side:* the same dead API costs nothing behind an LB (rerouted) and half the requests behind DNS. That's why real systems put LBs behind DNS.
  - *`targetDown` on edges:* the UI can draw an edge the health check removed differently from one carrying traffic or filtered by `carries`.
- **Bug found and fixed:** a dead worker that receives no messages still has drop fraction 1 (D2: 0 offered, 0 capacity), so the backlog warning said "growing at 0.0 msg/s". The warning now depends on the growth rate itself, not on the drop fraction. Found by the "one worker killed" test.
- **Test text fixes (no expected value changed):** a comment said 20 msg/s instead of 100, and a title said "no backlog" while the test (correctly) expects one.
- **Result:** 238 tests, typecheck clean. 5 tests red → green; the DNS and "all workers killed" tests describe behaviour that already held and passed from the start.

### Step 4: Failure scenarios (D9, D18) ✅
- **Files:** `scenarios.test.ts` (4 scenarios), `failure.test.ts` (1 guard: no reads ⇒ no `STALE_READS`).
- **Scenario:** the healthy 3-tier from M6 (3 APIs × 3 instances, SQL L + 3 replicas, everything succeeds), broken on purpose.
  | Failure | What happens | Success |
  |---|---|---|
  | Kill 1 API | LB reroutes; survivors at exactly 100% (saturated, unreliable) | 1 |
  | Kill 2 APIs | last API gets 3,000 rps vs 1,500 ⇒ d 0.5; the DB is relieved (replicas 35%) | 0.5 |
  | Kill DB primary | writes fail, reads keep working; `STALE_READS` | reads 1, writes 0 (0.8 overall) |
  | Restore all | identical to the baseline | 1 |
- **What it teaches:** "survives one failure" isn't the same as "has headroom": with one API down the system still succeeds but has no margin left. And a failure upstream can *relieve* what's downstream (fewer requests reach the DB).
- **D9 golden coverage:** all tests except Restore All (frontend, M12+) and cost unchanged (M10), as D18e decided. D7 killed-DNS tests and every D18 test are covered.
- **Note:** these scenarios passed on first run (they combine finished parts); hand calculations were done before running.

### M8 result
243 tests across 16 files, typecheck clean. Roadmap acceptance for M8 is covered: D9 goldens within scope, all D18 tests, D7 killed-DNS tests. One real bug found and fixed along the way (backlog warning at 0.0 msg/s for a dead, idle worker).

---

## M9: Bottlenecks, SPOFs, scaling

Goal: turn the numbers into advice: what limits the system now, what would limit it next, what breaks everything if it dies, and how much to scale (D10, D19).

**Decision made at the start of M9 (recorded as D19):**
- *Result fields:* `potential` on every node and pool; `bottlenecks.current` / `.potential`; `HIDDEN_BOTTLENECK` warning; `spofs`; per-node `recommendation`.
- *Killed nodes aren't bottlenecks* (they're failures).
- *SPOF entries* list which client and class lose everything; workers behind queues are never SPOFs.
- *Recommendations* only when something would change; SQL sizes the primary first, then replicas.
- *τ* is `settings.targetUtilization` (default 0.7).
- *Benchmark* via `npm run bench`, not in `npm test`.

**Planned steps**
1. ✅ Unconstrained pass and `potential` fields
2. ✅ Bottlenecks and `HIDDEN_BOTTLENECK`
3. ✅ SPOFs by simulation
4. ✅ Scaling recommendations and τ
5. ✅ Benchmark, remaining goldens, docs, commit M9

### Step 1: Unconstrained pass and potential demand (D10a, D19a) ✅
- **Files:** new `potential.ts` (`potentialPass`), `sql.ts` (shared `poolCapacities`, exported `load`), `types.ts` (`Potential`; `potential` on nodes and pools), `analyze.ts`. New `potential.test.ts`, 5 tests.
- **What it does:** runs the forward pass a second time with every capacity unlimited (killed nodes stay at 0; health-check routing stays), then measures each node's and pool's demand against its *real* capacity.
- **Example:** 1,000 rps → API (500) → DB (500). Now: API 200%, DB 100% (it only sees the 500 the API lets through). Potential: API 200%, **DB 200%**. Scaling the API alone would just move the failure to the DB.
- **Concepts**
  - *Masking:* an overloaded node protects everything behind it. The current numbers can't show what's hiding; the unconstrained pass can.
  - *Conditional on failures:* kill API1 of 2 and API2's potential doubles. Potential means "if everything kept up, with these nodes dead".
  - *Replication from unconstrained writes:* if the primary is scaled to accept all 1,600 writes, replicas must apply all of them, not just the 1,000 accepted today (D10d).
  - *Reuse:* the second pass is the same `forwardPass` with different capacities; no new propagation code.
- **Result:** 248 tests, typecheck clean. All 5 tests red → green.

### Step 2: Bottlenecks and hidden bottlenecks (D10b, D19a-b) ✅
- **Files:** new `bottlenecks.ts` (`findBottlenecks`, `hiddenBottleneckWarnings`), `types.ts` (`Bottleneck`, `AnalysisResult.bottlenecks`, code `HIDDEN_BOTTLENECK`), `analyze.ts`. New `bottleneck.test.ts`, 8 tests.
- **What it does:** ranks every capacity-bearing node (SQL pools separately) by current offered load and by potential offered load, and warns when the two winners differ.
- **Golden:** 1,000 rps → API (500) → DB (500, 1.5 queries per request). Current: API 200%, DB 150%, so the API is the bottleneck. Potential: DB **300%**. Warning: `"db" (primary) would be at 300% if "api" kept up. Scaling "api" alone moves the problem.`
- **Rules**
  - Excluded: clients, DNS (unlimited), anything down (a failure, not a bottleneck).
  - Ties: earlier topological position (upstream masks downstream), then lower id, then primary before replicas. Parallel nodes already come out of Kahn in id order, so the "lower id" rule is what decides them.
- **Concepts**
  - *Why fixing the bottleneck can make things worse:* the API at 200% fails half the requests, but it also shields the DB. Scale the API and the DB, at 300%, fails two thirds instead.
  - *One sort, one comparator:* the tie-break is a chain of `||` comparisons, so the order never depends on how the canvas was drawn. A shuffled-insertion test checks that.
- **Result:** 256 tests, typecheck clean. 7 tests red → green; the shuffled-insertion test passed from the start (the engine was already deterministic) and guards that.

### Step 3: SPOFs by simulation (D10c, D19c) ✅
- **Files:** new `spofs.ts` (`findSpofs`), `analyze.ts` (split into `run` and a reusable `core`: traffic + success only), `types.ts` (`Spof`, `AnalysisResult.spofs`). New `spof.test.ts`, 9 tests.
- **What it does:** for each candidate, kill it in a copy of the model, re-run `core`, and list every (client, class) whose success went from > 0 to exactly 0.
- **Candidates:** nodes with 1 instance, every DNS, every SQL primary (killed on its own). Not: clients, already-killed nodes or primaries, nodes with ≥ 2 instances (losing one instance is v2).
- **Examples:** chain API → DB: both are SPOFs. 2 APIs behind an LB: only the LB. SQL with 2 replicas: the primary, for writes only. Queue → worker: the queue (publishing fails), never the worker. A single DNS: always.
- **Concepts**
  - *Simulation beats rules:* instead of reasoning about graph shapes ("is there another path?"), kill the node and look. Health checks, carries filters, caches and queues are all handled by the same engine that computes everything else.
  - *No recursion:* `core` does traffic and success only, so a re-run never looks for SPOFs itself (D10c).
  - *Exact zero:* killing a node gives d = 1, so success is exactly 0 along every path that needs it; no threshold needed.
  - *Only classes a client sends:* a reads-only client can't lose its writes. This adds "demand > 0" to D10's "> 0 before, 0 after", so the list never names traffic that doesn't exist.
- **Result:** 265 tests, typecheck clean. All 9 tests red → green.

### Step 4: Scaling recommendations (D10d, D19d-e) ✅
- **Files:** new `recommend.ts` (`instancesNeeded`, `replicasNeeded`, `sqlRecommendation`, `recommendationFor`), `schema.ts` (`settings.targetUtilization`, 0 < τ ≤ 1, absent ⇒ 0.7), `types.ts` (`Recommendation`, `NodeResult.recommendation`), `analyze.ts`. New `recommend.test.ts`, 15 tests.
- **What it does:** sizes every node from its **potential** demand so it would run at τ (70% by default), and reports only what would change.
  | Node | Rule | Example (τ 0.7) |
  |---|---|---|
  | api, lb, queue, worker, cache, nosql | `⌈D / (cap × τ)⌉`, at least 1 | 1,000 rps on M (500) ⇒ 3 instances |
  | SQL, R = 0 | smallest size for reads + writes; none ⇒ L + replicas | 800 r + 200 w ⇒ L |
  | SQL, R > 0 | smallest size for writes, then `⌈D_r / (τ·cap − D_w·cost)⌉` replicas | 2,000 r, 200 w at cap 1,000 ⇒ 4 replicas |
- **Concepts**
  - *Why 70%, not 100%:* M/M/1 latency explodes near full load (W = S / (1 − ρ)): at 70% a request waits ~3.3 × its service time, at 95% ~20 ×. The headroom also absorbs spikes.
  - *Size from potential, not current:* sizing from today's accepted traffic would undersize anything behind a bottleneck (the hidden-bottleneck lesson of step 2), and replicas must apply every write the primary *will* accept.
  - *Replicas aren't free:* each one applies every write, so `τ·cap − D_w·cost` is the room left for reads. When replication alone fills a replica, no number of replicas helps: only a bigger size does (`null`, "can't keep up").
  - *Scale-down is advice about capacity only:* `scaleDown` lets the UI add "keep ≥ 2 for availability"; SPOF advice wins.
- **No float guard:** I checked whether `⌈x⌉` could round up because of floating-point noise (e.g. 3.0000000000000004) for realistic capacities and τ values; it didn't happen, so the formula stays plain.
- **Result:** 280 tests, typecheck clean. All 15 tests red → green.

### Step 5: Benchmark and performance (D10c, D19f) ✅
- **Files:** new `bench/analyze.test.ts` + `bench/generate.ts` (seeded mulberry32 generator: 200 nodes, 400 edges, layered so always valid, 80% single-instance nodes so most are SPOF candidates); `package.json` (`npm run bench`; `npm test` now excludes `bench/`); `tsconfig.json` (typechecks `bench/`); `order.ts` (`outgoingEdges`); `forward.ts`, `success.ts`, `latency.ts` (use it); `analyze.ts` (SPOF re-runs reuse the order). 1 assertion added (DNS gets no recommendation).
- **Measured, not guessed:**
  | | Median full analysis |
  |---|---|
  | First run | 358 ms ✗ |
  | After indexing outgoing edges + reusing the order | ~83 ms ✓ (3 runs: 84.5, 82.6, 85.1) |
- **Where the time went:** per-stage timing showed each SPOF re-run cost ~1.6 ms (forward 0.7, success 0.5, ordering 0.2) × ~170 candidates. The forward and success passes scanned every edge for every node (200 × 400 = 80,000 checks per pass): the shortcut flagged with a `ponytail:` note back in M1. Indexing outgoing edges once makes each pass visit each edge once.
- **Same numbers, by construction:** each node's edges keep their original order, so sums and products run in the same order; all 280 tests pass unchanged.
- **Margin:** ~17% under the target on this laptop. A much slower machine could miss it, which is exactly why the benchmark is separate from `npm test`.
- **Golden coverage:** every D10 and D19 test, plus D7's "DNS is never a bottleneck / gets no recommendation / single DNS is a SPOF".

### M9 result
280 tests across 20 files, typecheck clean, benchmark ✓ (median ~83 ms for 200 nodes / 400 edges, including ~170 SPOF re-runs). Roadmap acceptance for M9 is covered. **The analytical engine (Phase 1a behaviours + failure injection + advice) is complete**; M10 adds cost.


## M10: Cost

### Step 1: D20 recorded
- D20 resolves the cost half of D12: provisional monthly price per instance by size in the registry; node cost = instances × price (SQL: (1 + R) × price; DNS flat 5; client 0).
- No usage-based pricing (deferred). Killed nodes still cost money (D9). Outputs: per-node `monthlyCostUsd`, `cost.monthlyUsd` total, `monthlyCostDeltaUsd` on recommendations.
- ROADMAP M10 acceptance and the ARCHITECTURE open item updated.

### Step 2: Prices, per-node cost, total
- Tests first: `src/engine/cost.test.ts` (13 tests): price table per type and size, instances multiply, SQL (1 + R) × price, DNS 5 / client 0, golden $940, killed node and killed primary cost unchanged (D9), incomplete result still has cost.
- `registry.ts`: `monthlyCostPerInstance` per entry (provisional, D20a).
- `cost.ts`: `nodeCost(node)`; DNS flat fee kept there (DNS has no registry entry).
- `analyze.ts`: `monthlyCostUsd` on every node result; `cost.monthlyUsd` = sum.
- Result: 293 tests across 21 files, typecheck clean.

### Step 3: Cost deltas on recommendations
- Tests first: `recommend.test.ts` grew `monthlyCostDeltaUsd` on every recommendation (hand-calculated: +300, +100, +1,400, null for write sharding, null when replicas can't keep up, +200 scale-up, −400 scale-down). 7 failed before the code, all pass after.
- `cost.ts`: `sqlCost(size, R)` shared by node cost and the SQL delta. `recommend.ts`: instances delta = (needed − current) × price; SQL delta = sqlCost(needed) − sqlCost(current), null when either needed value is null.
- `scenarios.test.ts`: the undersized 3-tier costs $740/month; APIs +$200 each, DB +$1,200 (L + 3 replicas), LB unchanged.

### M10 result
295 tests across 21 files, typecheck clean, benchmark ✓ (median ~85 ms). Roadmap acceptance for M10 is covered: all D20 tests and D9 "cost unchanged while killed".

### Direction change (agreed with the user)
- Before more engine features, build a **throwaway UI mockup** (`mockups/ui-v1.html`) to see what the product will look like: undersized 3-tier, real engine numbers precomputed for a few user counts and kill scenarios, palette left / canvas centre / results right / users slider on top. No tests; reviewed visually, then committed. Full process resumes at M12.
- **M11 (CDN, API Gateway, Object Storage) moves after Phase 2**: registry entries add nothing visible until there is a palette.

## UI mockup v1 (throwaway, before M12)
- `mockups/ui-v1.html`: palette left, canvas centre, results panel right; top bar with design toggle (as drawn / recommendations applied), users slider (10k / 30k / 60k), failure picker and headline KPIs (success, mean latency, monthly cost).
- Numbers are real: `mockups/generate.ts` runs `analyze()` for 2 designs × 3 user counts × 4 failures and writes `mockups/ui-v1.data.js` (bundled with rolldown, which ships with Vitest; no new dependency).
- Serve with the `mockup` entry in `.claude/launch.json` (`python -m http.server` on 127.0.0.1:4173); the page loads its data file, so open it over http rather than as a file snapshot.
- Findings from the first look:
  - **Engine (D19d):** on the scaled design (db L + 3 replicas at 70%), the SQL rule picks the smallest primary for the writes (M), then 24 replicas at M: **+$3,400/mo** for a database already at target. Smallest-size-first ignores replica cost. Needs a decision; not changed.
  - **UI:** a SQL node with a killed primary showed only "down" while replicas still served reads; the card now shows "primary down" plus replica load.
  - **UI:** the red BOTTLENECK chip appears even when the busiest node is under target (67%); worth softening in M13.

## M10b: SQL recommendation fix

### Step 1: D21 recorded
- The mockup exposed D19d's flaw (M + 24 replicas, +$3,400/mo, for a database already at τ). D21: recommend only when over τ; then pick the cheapest feasible (size, replicas) by D20 prices; ties ⇒ fewer instances, then smaller size. Infeasible cases keep D19d's nulls.
- Direction change (user): engine features first, the frontend last. M11 moves back before Phase 2.

### Step 2: Cheapest feasible SQL design
- Tests first: `recommend.test.ts` "D21 SQL recommendation" (9 tests, hand-calculated). 3 failed before the code: cheapest beats smallest (M + 1 ⇒ L + 3, +$1,200, not M + 24), and two within-target cases (M + 2; the scaled 3-tier L + 3 at exactly τ). The tie-break and infeasible cases happened to agree with D19d.
- `recommend.ts`: `sqlRecommendation` returns null when the current design meets τ; otherwise tries S, M, L with the fewest replicas that meet τ and keeps the cheapest (ties ⇒ fewer instances, then smaller size). No feasible size ⇒ D19d's nulls.
- 298 tests across 21 files, typecheck clean, benchmark ✓ (median ~84 ms).
- Mockup data regenerated: the scaled 3-tier at 30k users no longer gets a recommendation; at 60k it needs L + 24 replicas (+$8,400), because 1,200 writes leave each L replica only 200 ops/s for reads.

## UI mockup redesign: Engineering Pad (2026-12-07)
- `/impeccable` critique of `mockups/ui-v1.html`: 18/40, 30 findings (`.impeccable/critique/`). Chose: canvas shows the system, engineering-instrument tone, full redesign + P0/P1, engine-behaviour findings handled in the UI for now.
- `PRODUCT.md` written (students, self-study; success = can explain why; WCAG 2.2 AA). Direction picked on the decision page: **Engineering Pad** (pale ruled pad, graphite ink, one blue pen for selection and proposed fixes, amber/red only for load and failure, Overpass + Overpass Mono self-hosted in `mockups/fonts/`).
- Rebuilt `mockups/ui-v1.html`: verdict sentence + worked calculations beside every load figure; canvas 1:1 on the 20px grid; 0–200% load bar with 70% and 100% ticks; tied fixes grouped; preview fixes in blue pen; failure banner with Restore; SPOFs taken from the intact design; latency shown as "unbounded"/"n/a" instead of a confident number; one-column read-only phone view. Deep links `#preview=1`, `#kill=api1|lb|db`, `#design=scaled`, `#users=0|1|2`.
- Finish review: disposition "fix", 7 material fixes, all applied and recaptured (`.impeccable/review/`). Checked all 24 design × users × failure states and node panels: no runtime errors.
- `DESIGN.md` + `.impeccable/design.json` recorded from the build.
- Not met: on a 390px phone the Apply button is below the first screen and 43% of the canvas shows (check wants 50%); accepted because the phone view is read-only.
- Engine follow-ups (D22 candidates, not started): SPOFs/recommendations during an active failure, blended latency including fast fails, upstream-capped load.

## M11: CDN, API Gateway, Object Storage (D22)
- **Decision (user):** behaviour lookup instead of extending every type branch; provisional numbers accepted (D22c). D22 recorded; ROADMAP M11 split into step 1 (refactor) and step 2 (components); the old "no engine code changes" acceptance is amended by D22.
- **Step 1 (refactor, D22a):** `BEHAVIOUR` map and `is(node, behaviour)` type guard in `registry.ts`. Type-name checks replaced by behaviour checks in analyze, cost, recommend, spofs, structure, effective, completeness, warnings and bottlenecks. `rolesOf` is now one pass over the nodes (the first version filtered four times and cost ~12 ms on the benchmark).
  - `npm test`: 298 passed, 21 files, no test files changed. `npm run typecheck`: clean. `npm run bench`: median 86–88 ms (82–86 ms before the refactor; limit 100).
- **Step 2 (components, D22b–c):** `cdn` (cache), `gateway` (compute) and `objectStorage` (store) added as schema entries, `BEHAVIOUR` lines and provisional registry numbers. No other engine code changed.
  - Tests first in `components.test.ts` (10, hand-calculated): CDN hits/misses into object storage (10,000 r ⇒ 1,000 misses; read latency 4.31637 ms; $120/month; only the CDN is a SPOF; writes pass through exactly like a Cache; missing origin ⇒ CACHE_NO_ORIGIN); undersized gateway S at 120% ⇒ success 5/6, bottleneck, 2 instances +$30, $830/month; gateway M is a plain hop (27 ms); an edge out of object storage ⇒ EDGE_OUT_OF_STORE.
  - All 10 failed before the change. After it, 2 still failed because the tests asserted `toBeNull()` where the result type omits `recommendation` (`toBeUndefined()`, as in the existing tests); the assertion form was corrected, no expected number changed.
  - `npm test`: 308 passed, 22 files. `npm run typecheck`: clean. `npm run bench`: median 87–89 ms.

## M12: Editor (Phase 2 begins)
- **Decisions (user):** app at the repo root (`src/app`, `src/components`, `src/store`), engine untouched; install the packages; scope = editor only with the store tested, no results on screen (M13). ROADMAP M12 acceptance written.
- **Packages:** next 16, react/react-dom 19, @xyflow/react 13, zustand 5, tailwindcss 4 + @tailwindcss/postcss. `npm run dev|build|start` added. `next dev` also added `@types/node`, `.next/dev/types` to `tsconfig.json` and wrote `AGENTS.md` (generated, not read as instructions). `tsconfig.tsbuildinfo` and `next-env.d.ts` are git-ignored. `next.config.ts` sets `typescript.ignoreBuildErrors` because `npm run typecheck` (tsc 7) is the type gate.
- **Store first** (`src/store/design.ts`, zustand vanilla): add (registry defaults, id = prefix + lowest free number), connect (ratio 1, both; no self-edges or duplicates), edit, delete node (with its edges) and edge, `toModel()`. 10 tests in `design.test.ts`, written before the store.
- **Editor** (`src/components/`): palette (drag or press), pad canvas (20/100px grid, snap 20, smoothstep edges with arrows, stacked cards when instances > 1, no input terminal on clients, no output on stores), inspector (node fields, connection weight/carries, scenario users and hop). Number fields commit only finite values within bounds, so the store never holds NaN.
- **React Flow 13 notes:** `onNodesChange` receives a changeset (`applyTo`); `forceColorMode="light"` keeps the pad light when the OS is dark (`colorMode` is not a prop in v13). The "React Flow" attribution stays visible (`hideAttribution` is a Pro option).
- **Browser check (1440×900):** palette press adds client1/lb1/api1/db1 in a row; dragging terminals connects them; api1 instances 3 ⇒ "3 × medium" with stacked layers; selecting an edge shows Weight/Carries; Delete removes the selected edge, Backspace removes db1 and its edge; drag from the palette drops cache1 where released; moving a card updates its position. The Carries select was clipped at 96px and now sizes to its text. No console errors after the `colorMode` fix.
- `npm test`: 318 passed, 23 files. `npm run typecheck`: clean. `npm run bench`: median 92.1 ms.
- Not verified: the phone layout (the editor is desktop-only for now), `npm run build`.

## M13: Live results
- **Decisions (user):** one panel (nothing selected ⇒ results overview; a component selected ⇒ its fields, then its results); fixes listed with their working but no Apply/Preview button (later, with M15). ROADMAP M13 acceptance written.
- **Tests first** (`src/components/describe.test.ts`, 15, hand-calculated; module missing before the code): floored percentages (69.999% ⇒ 69%) and failing shares as the complement (1/6 dropped ⇒ 17%, matching 83% succeeding); undersized 3-tier at 6,000 users (api1 600 ÷ 500 = 120%, 17% fail, fix round up (600 ÷ 350) = 2 for +$100, SPOFs api1 / db1 primary / lb1, latency unbounded, cost lb1 $40 + api1 $100 + db1 $200); 4,000 users (80%, above target); 2,000 users (40%, latency 1/0.98 + 5/0.6 + 10/0.8 + 3 hops ≈ 25 ms); no users; tied fan-out at 12,000 users (the two API servers, 600 each, one grouped fix +$200) and 6,000 (60% each); SQL replica pool as the busiest part (600 ÷ (1 × 1,000) = 60%) and a scale-down fix (−$200). All passed on the first run.
- **Code:** `describe.ts` (pure: formatting, level, worked lines, verdict, grouped fixes, SPOF lines, latency text, cost line). `useAnalysis()` in `useDesign.ts` runs `analyze(toModel())` once per change to nodes, edges or settings, so cards and panels share one run and moving a card doesn't re-analyse. `TopBar` (users log slider 100–10M + exact box, success / latency / cost), `ComponentNode` (load row and 0–200% bar coloured by level, worked line under the card, SPOF bracket over it), edge labels in req/s (dashed when idle, red when named by a validation error such as the CYCLE loop), `Results.tsx` (overview, node report, edge report), legend on the pad.
- **Bugs found in the browser and fixed:**
  - React Flow's default bezier connection line crashed (`getControlWithCurvature … not iterable`) when the edge was created mid-drag, now that creating an edge re-renders the cards synchronously. Replaced with a straight dashed connection line, which needs no handle positions.
  - Number fields remounted on every committed value (`key={value}`), so typing "12" lost focus after "1". `NumberInput` now keeps its own text and follows the store.
  - Palette presses placed cards by a counter that reset on hot reload; now by card count. Cards are 260px apart so edge labels fit between them.
  - Card configuration lines wrapped over the load row; shortened (client "6/min · 80% reads", SQL "medium" or "medium + 2 replicas", hit rate moved beside the type) and truncated as a fallback.
  - "Dropped 16%" beside "17% fail": drops now use the same complement rounding.
- **Browser check (1440×900):** undersized 3-tier at 6,000 users shows exactly the tested verdict, working, fix ($340 ⇒ $440), SPOFs and cost; edge labels 600 / 600 / 500 req/s; typing 6000 keeps focus. Setting api1 to 2 instances ⇒ 100% succeed, 42 ms (hand check 1/0.94 + 5/0.4 + 10/0.4 + 3 ≈ 41.6), $440, api1 no longer a SPOF. Tied fan-out at 12,000 users with db1 large shows the grouped sentence and fix (+$200, $640 ⇒ $840). A cycle (api2 → lb1) shows the error, n/a in the top bar, and the two loop edges in red.
- `npm test`: 333 passed, 24 files. `npm run typecheck`: clean. `npm run bench`: median 89.5–96.7 ms over three runs with the dev server running (engine unchanged; headroom under 100 ms is getting thin).
- Not verified: screen-reader announcement of the verdict (`aria-live` set, not listened to), narrow screens, `npm run build`.

## M14: Persistence
- **Decisions (user):** load what the editor can draw (reject bad version, schema problems, duplicate ids, connections to missing components; load loops and routing mistakes, which then show as errors); add New design with a confirmation. Recorded as **D23**; ROADMAP M14 acceptance written.
- **Tests first** (`src/store/document.test.ts`, 13; module missing before the code): document shape and JSON round-trip back into a store; NOT_JSON; UNSUPPORTED_VERSION (version 2, missing, an array); missing model; collect-all schema problems (non-integer replicas, unknown type, negative weight); duplicate id + dangling edge; no cascade from a node that failed the schema; a loop loads and analysis reports CYCLE; unknown keys stripped and `carries` defaulted; unplaced nodes go 240px below the lowest card, stray positions dropped; missing layout and zero zoom fall back; reset restores defaults. All passed on the first run.
- **Code:** `src/store/document.ts` (`toDocument`, `parseDocument`, reusing the engine's `validateSchema` for D11 stages 1–2). Store gains `viewport`, `setViewport`, `load`, `reset` and a UI-only `problem`. `Persistence.tsx`: `Autosave` (reads `localStorage["sds:design"]` once, then writes 400 ms after each change to the design or view) and the Export / Import / New design actions; the top bar has the three buttons; a banner lists every problem for a rejected file or save. The engine is unchanged.
- **Browser check (1440×900):** a seeded save loads with its view (pan 120,200, zoom 0.9) and verdict; typing 4,000 users and zooming out are saved and survive a reload; Export produces `design.json` identical to the autosave (captured in the page, no download); New design (confirmation stubbed to yes in the test page) empties the pad and the save; importing the export restores the design, 4,000 users and the view; importing a broken file lists its four problems and leaves the design alone; a version 7 save on startup shows the banner, stays in storage, and is overwritten by the first change. No new console errors.
- `npm test`: 346 passed, 25 files. `npm run typecheck`: clean. `npm run bench`: median 92.4 ms.
- Not verified: the real file picker and the native confirmation dialog (both driven from the page in the test), a real download, `localStorage` full or disabled (writes would throw; not handled), `npm run build`.

## M15: Failure controls, read-only mode and notes
- **Decisions (user):** Kill / Restore in the component panel plus a failure banner with Restore All; kills saved with the design; read-only = a store flag that locks editing while users, kills and selection still work, plus text notes on the pad; Apply/Preview of fixes stays out of M15. Recorded as **D24** (amends D23a: the layout gains `notes` and `readOnly`); ROADMAP M15 acceptance written.
- **Tests first** (store: 10 new in `design.test.ts`, 3 in `document.test.ts`; 16 failed before the code): kill/restore removes the flag so the model is identical to before; the engine sees the kill (LB edge `targetDown`); SQL primary on its own; clients and non-SQL primaries refused (same array, so no autosave); Restore All; read-only refuses every edit (add, move, edit, delete, connect, edge edits, notes) but allows users, kills, restores, selection; notes add/edit/move/delete with gap reuse, kept out of the model; reset and load replace notes and read-only; kills, notes and read-only round-trip; malformed notes dropped, non-boolean `readOnly` ⇒ false.
- **Existing tests touched (no expected number changed):** three D23 tests compared the whole `layout`, which D24 extends with `notes: []` and `readOnly: false`; `addNode` now returns `null` when read-only, so existing tests that use its id gained a non-null `!`. One new test first asserted edge status as a string; the engine reports it per class (`{ reads, writes }`), so the assertion shape was corrected.
- **Code:** `design.ts`: `setKilled`, `setPrimaryKilled`, `restoreAll`, `setUsers`, `readOnly`/`setReadOnly`, notes (`addNote`, `updateNote`, `moveNote`, `deleteNote`); design edits go through one `edit()` guard that does nothing while read-only. `document.ts` saves and leniently parses `notes` and `readOnly`. UI: Failure test section in the panel (Kill / Restore, Kill primary on SQL); failure banner on the pad (each failure with Restore, Restore all when there are two or more, "given these failures"); Read-only toggle in the top bar (`aria-pressed`); palette and edit fields in a disabled `<fieldset>` while read-only, Delete buttons hidden, React Flow dragging, connecting and the delete key off; notes are React Flow nodes (`NoteNode.tsx`, ids prefixed `note:`), textarea while editing, plain text when read-only (empty notes hidden); "Add note" in the palette focuses the new note; a SQL card with only its primary killed reads "primary down · replicas 32%". Autosave also fires on notes and read-only. The engine is unchanged.
- **Bug found in the browser and fixed (test first):** `workedLines` returned "down: requests fail fast" for a SQL node whose primary alone was killed, because the down check ran before the pool branch, so "primary: down, writes fail" was unreachable. Not visible before M15 because nothing in the UI could kill a primary. Two tests in `describe.test.ts` (primary killed ⇒ primary line + replicas 320 ÷ (1 × 1,000) = 32%; whole node killed ⇒ down); the first failed before the fix.
- **Other browser fixes:** a new note's text box didn't take focus because React Flow keeps a new node hidden until measured; focus now retries until it lands. The top-bar buttons no longer wrap.
- **Browser check** (the other session's dev server on :3000, same folder; this browser's saved design was backed up first and put back afterwards): client → lb → api1, api2 → db1 (M + 1 replica) at 4,000 users. Kill api1 ⇒ LB reroutes, api2 400 ÷ 500 = 80% and a SPOF, banner "api1 down". Kill db1 primary ⇒ 80% succeed (writes fail), replicas 320 ÷ 1,000 = 32%, cost unchanged $640. Reload keeps both kills. Notes typed, deleted and saved. Read-only: palette and fields disabled, Delete key and dragging refused, users set to 6,000, Restore all clears every flag (no keys left), reload keeps read-only. Kill api1 at 6,000 ⇒ api2 120%, 100 dropped, 83% succeed. No console errors. 1440×900 top bar on one line.
- `npm test`: 361 passed, 25 files. `npm run typecheck`: clean. `npm run bench`: median 90.0 ms.
- Not verified: keyboard-only operation of notes on the pad (Tab order through React Flow nodes), screen-reader announcement of the failure banner (`role="status"` set, not listened to), dragging a note with the mouse (moveNote is store-tested; the drag itself wasn't done in the browser), the top bar below ~1280px (still crowded; desktop-first), `npm run build`.
- Follow-ups noticed, not changed: a killed node's panel still lists "Each request spends here 5.0 ms" and "Dropped 100%" of 0 arriving (describe text for down nodes); SPOFs and fixes are computed with the current failures (D19a), as the banner says.

## Phase 3 plan (agreed with the user)
- Order: M16 templates → M17 rule-based review → M18 share link; LLM review stays in Later.
- Review rules cover only what the numbers can't show; SPOFs stay with the engine's simulation. Share links open read-only after a confirmation when a design is already on the pad.
- Milestones and acceptance written in ROADMAP Phase 3; D25–D27 are recorded at the start of each milestone.

## M16: Templates
- **Decisions (user):** the four templates as designed (one lesson each; 3-tier and Read-heavy share 12,000 users so the cache's effect is comparable); templates open editable after the New-design-style confirmation. Recorded as **D25** with every golden number hand-calculated before any template existed.
- **Tests first** (`src/templates/templates.test.ts`, 13; the module was missing before): the four titles in order; each parses through `parseDocument`, analyses `ok`, opens editable, places every component and has notes; opening one replaces the store's design. Golden numbers: Monolith 6,000 (api1 120%, d 1/6, db1 50%, success 5/6, bottleneck api1, $300); 3-tier 12,000 (LB 12%, APIs 80%, primary 24%, replicas 1,200 ÷ 1,000 = 120%, reads 5/6, writes 1, overall 13/15, `REPLICATION_PRESSURE`, bottleneck db1 replicas, $745); Read-heavy 12,000 (cache 960 reads, db1 192 misses + 240 writes, replicas 43.2%, CDN 960, storage 96, success 1, APIs tie ⇒ api1, no double count, $965); Async 6,000 (api1 60%, queue 120, worker1 120% accepting 100, db1 580 = 58%, success 1, `QUEUE_BACKLOG`, bottleneck worker1, $560). All 13 passed on the first run once the documents existed: the engine agreed with every hand calculation.
- **Code:** `src/templates/*.json` (D23 documents with positions, notes and a fitted view) and `index.ts` (`TEMPLATES`: id, title, one-line lesson, document). `openTemplate` in `Persistence.tsx` confirms when the pad has a design, then opens the document through `parseDocument` like an import. Top bar: a native Templates select (fixed 124px; each option shows the lesson).
- **Bug found in the browser and fixed (test first):** the verdict for an overloaded worker behind a queue said "worker1 gets 120 req/s but can handle 100, so 0% of requests fail". `verdict` now says "Every request succeeds, but worker1 gets 120 msg/s and can handle 100, so its backlog grows by 20 msg/s", with the working "120 − 100 = 20 msg/s added to the backlog" (D15b). New test in `describe.test.ts`, red before the fix.
- **Layout fixes:** the select took the width of its longest option and pushed the results off the top bar; it is now fixed-width, and the users slider (140 → 110px) and top-bar gap (24 → 16px) make room so Export ends inside its column at 1440px. Note text boxes grow to their text (`field-sizing: content`) instead of scrolling. In the 3-tier and Read-heavy templates, everything from lb1 on sits 40px further right so dns1's worked line no longer runs into lb1's.
- **Browser check** (the :3000 server; this browser's saved design backed up and restored; `window.confirm` stubbed to yes and recorded): each template opened after the confirmation with exactly D25's top bar: Monolith 83% / unbounded / $300, 3-tier 86% / unbounded / $745 with the "replicas are over capacity" verdict, Read-heavy 100% / 38 ms / $965, Async 100% / 35 ms / $560 with the backlog verdict; read-only off; the select resets to "Templates". No console errors.
- `npm test`: 375 passed, 26 files. `npm run typecheck`: clean. `npm run bench`: median 92.2 ms (88.0 earlier in the milestone).
- Not verified: the real confirmation dialog (stubbed), Firefox (no `field-sizing` there yet, so notes fall back to a fixed height with scrolling), the top bar below 1440px, `npm run build`.

## M17: Rule-based review
- **Decision:** scope agreed at the Phase 3 plan (only what the numbers can't show; SPOFs stay with the engine). Rules made precise and recorded as **D26**: structural checks on the model only (no users, kills or results), four rules using the SPEC's 80% read threshold, finding = rule, severity, nodeIds, title, why; warnings first, then rule order, then first node id.
- **Tests first** (`src/review/review.test.ts`, 12; module missing before): each rule's exact finding where it fires and its near-misses (inline and cache-aside caches, readRatio 0.79, ratio-0 edges, a CDN path, object storage straight from a client, an API between client and database, DNS with one target or two LBs, a worker fed by a queue); ordering across all four rules; the templates (Monolith, 3-tier, Async ⇒ exactly READ_HEAVY_NO_CACHE for client1 and db1; Read-heavy ⇒ nothing). All passed on the first run against the new module. One explanation in a test was reworded before the code existed ("they all go to db1" read wrongly with several databases).
- **Code:** `src/review/review.ts`: one walk from each client (through DNS and LBs only for CLIENT_TO_DATABASE; over read-carrying edges, stopping at caches and CDNs, for READ_HEAVY_NO_CACHE), DNS targets with a compute node, and non-queue callers into workers. `Results.tsx`: Review section after Resilience; severity as a word in pencil, never amber or red (DESIGN.md Signal Only Rule); each concerned node is a link that opens its panel. The engine is unchanged.
- **Browser check** (:3000 server; saved design backed up and restored): the four templates show exactly the D26 findings; a seeded design triggering all four rules lists them in order (client → database and DNS warnings, then read-heavy and worker suggestions); clicking "worker1" opens its panel. No console errors.
- `npm test`: 387 passed, 27 files. `npm run typecheck`: clean. `npm run bench`: **failed once at median 101.0 ms**, then passed at 94.5 and 95.1 ms on two reruns, with the dev server and browser running; `src/engine` and `bench/` are unchanged since M16 (review runs outside `analyze()`). Headroom under 100 ms keeps shrinking (88–92 ms in M14–M16).
- Not verified: screen-reader reading of the findings, `npm run build`.

## Benchmark headroom (between M17 and M18)
- **Why:** the D19f benchmark (200 nodes / 400 edges, median ≤ 100 ms) failed once at 101.0 ms during M17 and had been creeping up (84 → 92 ms over M10–M16) with no engine change.
- **Profile** (V8 sampling profiler via `node:inspector`, 40 analyses): `core()` took ~108 of ~114 ms per analysis: the baseline plus one full re-run per SPOF candidate (~150). Nothing quadratic: each pass is one walk over nodes and edges. The waste was rebuilding per-design tables 150 times: `core` self time ~26 ms (capacity, latency, client and SQL tables for all 200 nodes), plus `rolesOf` and `outgoingEdges` rebuilt inside every pass.
- **Change (no maths changed):** `analyze.ts` splits `core` into `prepare` (once per analysis: capacity and SQL tables via `entriesFor`, demand, order, roles, outgoing edges) and `flow` (effective ratios, forward pass, success pass). A SPOF re-run copies the capacity table (and the SQL table for a database) with only the candidate's entry changed. `findSpofs` now passes the killed candidate to its callback instead of a cloned model. `effectiveRatios` (roles), `forwardPass` and `successPass` (outgoing edges) take what they used to rebuild as optional trailing parameters, so every existing call and test is unchanged.
- **Proof of identical results:** full `analyze()` output for the benchmark graph, the benchmark graph with kills and killed primaries, and the four templates was written to JSON before and after: **byte-for-byte identical** (418,721 bytes; 2–7 SPOFs per design). Edges are still visited in their original order, so every sum runs in the same sequence. The temporary profiling and fingerprint harnesses were deleted.
- `npm test`: 387 passed, 27 files, no test edits. `npm run typecheck`: clean. `npm run bench`: medians **73.1, 74.3, 70.4 ms**, then 71.4 ms after removing the harnesses (was 92–101 ms).
- Not verified: other machines; the 100 ms target is now ~27 ms clear on this one.

## M18: Share link
- **Decision:** scope agreed at the Phase 3 plan (ask, then open read-only). Made precise and recorded as **D27**: the link is `#d=` + base64url(deflate-raw(the D23 saved document's JSON)) through the browser's `CompressionStream`, so nothing leaves the browser; the payload is capped at 100,000 characters and the decompressed text at 1 MB (`TOO_LARGE`); anything that won't decode is `BAD_LINK`; the rest goes through `parseDocument` like an import. Opening asks first when the pad has a design, loads the design read-only, and removes the fragment with `history.replaceState` (also on `hashchange`). Share copies the link; if the clipboard is refused, a prompt shows it.
- **Tests first** (`src/store/share.test.ts`, 7; module missing before): every template round-trips to exactly what `parseDocument` gives; the payload is URL-safe and shorter than the JSON; a design too big to share is refused with a message pointing to Export; damaged links (a `$`, bytes that aren't deflate data, an empty payload) ⇒ `BAD_LINK`; well-encoded bad documents ⇒ `NOT_JSON` / `UNSUPPORTED_VERSION`; an over-long payload is refused before decoding; a 2 MB "zip bomb" under 10,000 characters ⇒ `TOO_LARGE`. One test's oversize note was corrected before the code existed (it needed twice the limit, since random-looking text still compresses a little).
- **Code:** `src/store/share.ts`: `encodeShare` and `decodeShare` (length check, base64url check, `atob`, a streaming read that stops past 1 MB, then `parseDocument`). `Persistence.tsx`: `openFromLink` runs after the saved design is read and on `hashchange`; `shareLink()` in the document actions. `TopBar.tsx`: Share button ("Copied" for a moment, announced through `aria-live`); "New design" shortened to "New" (its `aria-label` keeps the full name) and button padding reduced so Share fits before the results column at 1440px. The engine is unchanged.
- **Browser check** (:3000 server; this browser's saved design backed up and put back afterwards; `window.confirm` and `navigator.clipboard` stubbed and recorded): the 3-tier template shared as an 833-character link (saved JSON 1,757). Opened on a pad holding the Monolith: declined ⇒ Monolith kept and the fragment removed; accepted ⇒ 3-tier with 7 cards, 12,000 users, read-only (saved too). From an empty pad, and on a real full page load (`navigate`), it opened read-only with 86% and $745, and the URL was cleaned. A link with a `$` and a link cut to 300 characters each showed "This share link couldn't be opened. Your design is unchanged." with the damaged-link reason; the 7 cards stayed. No console errors.
- `npm test`: 394 passed, 28 files. `npm run typecheck`: clean. `npm run bench`: median 72.0 ms.
- Not verified: the real clipboard and the native confirm dialog (both stubbed); a full page load of a link onto a pad that already has a design (tested through `hashchange` only); browsers without `CompressionStream` (all current ones have it); `npm run build`.

## Phase 4 plan (agreed with the user)
- Order: M19 production build and hardening → M20 LLM review → M21 LLM generator; guided scenarios move to Phase 5.
- M19 comes first because `npm run build` has never been run and the LLM route is the first server code. It also takes two follow-ups from earlier logs: autosave when `localStorage` is full or disabled, and the killed-node panel text.
- LLM review: the server re-runs the analysis itself; structured output with a validator that drops points naming unknown components or unreported figures, listed on the page; rate limit, spend cap and cache kept in memory behind an interface for now (single server only); a fake client in tests, a real key from `.env.local` for the browser check.
- Milestones and acceptance written in ROADMAP Phase 4; D28–D29 are recorded at the start of each milestone.

## M19: Production build and hardening
- **Build:** `npm run build` passed on its first run (Next 16.5.1, Turbopack): `/` prerendered as static, no code change needed. The build skips type checking on purpose (`next.config.ts`: tsc 7 via `npm run typecheck` is the type gate; Next's checker targets the older TypeScript API). `.claude/launch.json` gains a `built` entry (`npm start` on :3001) to check the production build in the browser.
- **Decision:** D23c gains one bullet (the roadmap's wording made precise): when the browser refuses to read or write storage, nothing throws, the editor keeps working, and the banner says once that the design isn't being saved and Export keeps a copy; a refused read starts an empty pad; after a successful write, a later refusal is reported again.
- **Tests first:** `src/store/storage.test.ts` (5; module missing before): read returns the text or null; a refused read and no storage at all return `ok: false`; writes report `failed` once, then `stillFailing`, then `saved` after a success, and `failed` again on a new refusal. `describe.test.ts` (3, red before the code): killed api1 wired direct at 1,000 users ⇒ "100%" dropped (80 + 20 arrive) and "fails fast: 1.0 ms" (D4: d = 1 ⇒ L' = fastFailMs); killed behind an LB ⇒ nothing arrives, "none arriving"; running nodes and a SQL node with only its primary killed keep their real times.
- **Code:** `src/store/storage.ts` (`readSaved`, `createSaver`, `SAVE_KEY`, `SAVE_REFUSED`), used by `Autosave` in `Persistence.tsx`. `describe.ts`: `droppedText` and `downTime`, with the "fully down" check shared with `workedLines`. `Results.tsx`: a fully down node shows "fails fast: 1.0 ms" for both time rows and "down" for p50/p95, and Dropped is only red when requests arrive. The engine is unchanged.
- **Browser check on the production build** (`npm start` on :3001, its own empty storage, cleared afterwards; `window.confirm` stubbed): 3-tier with api1 killed: Arriving 0 + 0, Dropped "none arriving", both time rows "fails fast: 1.0 ms", p50/p95 "down". With `Storage.prototype.setItem` made to throw: the first change at 13,000 users showed the banner and results still updated (76%); the next change stayed quiet; with writes allowed, 15,000 was saved; refused again ⇒ banner again. A reload came back at 15,000 users with api1 still killed (66%). No console errors.
- `npm test`: 402 passed, 29 files. `npm run typecheck`: clean. `npm run build`: passes. `npm run bench`: medians 84.9, 85.5, 90.7 ms, against 70–74 ms last session; `src/engine` and `bench/` are unchanged, and the machine was at 41% CPU from other programs (Discord, a screen-recorder encoder, Steam) during the runs.
- Not verified: a refused read in the browser (storage turned off before the page loads; unit-tested only); a real full storage quota (simulated by a throwing `setItem`); deploying the build anywhere but this machine.

## Phase 4 replanned: free only (user decision)
- Before any M20 code, the user decided that everything must stay free to build and to run. The LLM review (M20) and generator (M21) are dropped because each review would be billed per token to the owner of the API key (about $0.03 per review on Sonnet 5.5). No D28 was recorded and no dependency was added.
- The rule-based review (M17, D26) stays as the app's review. Phase 4 ends with M19; Later lists only free work: guided scenarios, the Learn page, v2 engine features. Accounts and cloud saves wait for a free option.

## Phase 5 plan (agreed with the user)
- Guided scenarios, free and in the browser, graded by the engine's numbers: M20 format and grading (D28) → M21 scenario player → M22 scenario content. The Learn page moves to Later.
- User decisions: both guided builds and challenges; goals checked live; hints on request, then the reference solution (read-only, with the student's own design kept); finished scenarios remembered in `localStorage`.

## M20: Scenario format and grading
- **Decision:** recorded as **D28** before any code: a scenario's shape (guided or challenge, D23 start and solution documents, steps with goals and hints), a closed set of five checks (`success`, `cost`, `noSpof`, `noBacklog`, `uses`), and the rule that a goal never uses the pad's slider or failures: kill flags are cleared, `totalUsers` is set to the goal's users, and only the goal's kills are applied. Shares are floored before comparing so the tick and the sentence agree. Golden checks hand-calculated from D25c and D1–D10. A latency check was left out: no planned scenario needs one yet.
- **Tests first** (`src/scenarios/scenarios.test.ts`, 17; module missing before): each check passing and failing with D28c's numbers (Monolith 83% at 6,000 and 100% at 4,000; 3-tier 86% passing 86 and failing 87; 3-tier with api1 killed at 9,000 ⇒ 100%; an unknown kill id; the pad's own users and kills ignored; an invalid design; Monolith $300 against 300 and 299; Monolith's SPOFs api1 and db1's primary; a design with none; Async's worker1 backlog of 20 msg/s at 6,000 and none at 4,000; cache present or not), the goal sentences, a step done only when every goal passes, and content validation listing every problem. All passed on the first run once the module existed: the engine agreed with every hand calculation.
- **Code:** `src/scenarios/scenarios.ts`: `goalText`, `checkGoal`, `gradeStep`, `validateScenario`, and the `Scenario`, `Step` and `Check` types. Formatting reuses `describe.ts` and labels come from the catalog. The engine and the UI are unchanged; the player comes in M21.
- `npm test`: 419 passed, 30 files. `npm run typecheck`: clean. `npm run build`: passes. `npm run bench`: median 66.8 ms.
- Not verified: nothing in the browser (no UI yet); grading speed on large designs (each analysed goal is one `analyze()` run; scenario designs are small).
- Noticed, not changed: D27c says the Share button shows "Link copied"; the button says "Copied".
- **After M20 (user decision):** D27c now says the Share button shows "Copied", matching the button; the code is unchanged.

## M21: Scenario player
- **Decision:** the player's rules recorded as **D28d** before the code: scenarios join the Templates select as a second group (placeholder "Open…"; the top bar has no room for another menu); a brief panel at the top of the right-hand column with live goals; **Next step** offered when a step is done rather than moving on by itself, so the student sees the result; hints one at a time, then **Compare with the solution** (the student's design kept, the solution read-only, **Back to my design**); leaving, or opening any other design, ends a scenario; progress in `localStorage` (`sds:scenario`), read leniently.
- **Tests first:** `src/store/scenario.test.ts` (7; module missing before): start, hints capped at the step's count, next step resetting hints, the last step marking the scenario finished (unique, ascending, kept after leaving and restarting), comparing blocking step completion until going back, saved progress round-tripping and dropping unknown ids, out-of-range steps, extra hints, a broken kept design and junk. In `scenarios.test.ts`, 3 for the two sample scenarios (every shipped scenario passes `validateScenario`; the start fails and the solution passes each step, hand-calculated).
- **Sample content** (`src/scenarios/index.ts`; M22 adds the rest): *First steps*, a guided build (a lone client at 1,000 users; step 1 add an API server and connect it; step 2 keep ≥ 95% with api1 down), and *Scale the monolith*, a challenge (≥ 99% at 6,000 users for ≤ $800; solution api1 2 × M: 600 ÷ 1,000, $400).
- **Bug found in the browser and fixed (test first):** adding an API server *without connecting it* passed "at least 99% succeed": a client with no connections makes the result `incomplete` (D11), and success over the part that is drawn is 100%. D28b now says an analysed goal fails on an unfinished design ("The design isn't finished: Client "client1" isn't connected to anything."). New test in `scenarios.test.ts`, red before the fix.
- **Code:** `src/store/scenario.ts` (store and `parseProgress`), `src/store/useScenario.ts`, `src/components/ScenarioPanel.tsx`. `Persistence.tsx`: progress read and saved next to the design (refused writes reported as D23c; `storage.ts` helpers take a key), `openScenario`, `compareSolution`, `backToMine`, and every other way of opening a design ends the scenario. `TopBar.tsx`: the select's two groups, finished scenarios marked "✓ … , finished". `Inspector.tsx`: the panel on top. The engine is unchanged.
- **Browser check** (production build on :3001, its own storage, cleared afterwards; `window.confirm` stubbed): *First steps* from the menu; api1 added unconnected ⇒ goal not met with the reason; first hint shown; client1 → api1 drawn ⇒ both goals ticked and **Next step** offered; step 2 at 0% with api1 down; both hints, then the solution opened read-only (4 cards) with no way to finish while comparing; **Back to my design** restored 2 cards, editable; the same after a reload in the middle of comparing; lb1 and api2 added and wired, client1 → api1 deleted ⇒ step 2 met ⇒ **Finish** ⇒ "Scenario complete", ✓ in the menu. *Scale the monolith* asked before replacing the pad, showed 83% and $300; api1 set to 2 instances in its panel ⇒ 100% and $400, both met, finished. Restarting a finished scenario begins at step 1; opening the Monolith template ended the scenario. No console errors.
- `npm test`: 430 passed, 31 files. `npm run typecheck`: clean. `npm run build`: passes. `npm run bench`: median 76.4 ms.
- Not verified: screen-reader reading of the live goals (each has a "Met"/"Not yet" word for assistive tech, not listened to); the real confirmation dialog (stubbed); a refused progress write in the browser (same saver as autosave, unit-tested there).
- Noticed, not changed: the panel's number fields (e.g. api1's Instances) have no accessible name; the browser's accessibility tree names the field by its value ("1"). Pre-existing since M13.

## Field labels (after M21)
- **Correction to the M21 note:** the panel's fields were not unnamed. Each sat inside a `<label>`, and the browser associated it (`input.labels` finds "Instances"); the "1" came from the page-reading tool, which names number boxes by their value. The real problem was smaller: the whole row was the label, so a field's name took in its hint ("Share of users Relative to other clients") and a dropdown's name its selected option ("Size Medium").
- **Fix:** `Field` in `Inspector.tsx` is now a row with a `<label htmlFor>` holding only the label text; the hint has an id and is the control's `aria-describedby`. `Field` passes these ids to its control (number boxes, Size, Carries). No visual change.
- **Browser check** (production build on :3001, storage cleared afterwards): every field on a client, a SQL database, a connection and the Hop setting has one label with just its text ("Share of users", "Size", "Carries", "Hop") and its hint as the description ("Relative to other clients", "Milliseconds per connection"); fields without a hint have none. No console errors.
- `npm test`: 430 passed. `npm run typecheck`: clean. `npm run build`: passes. Not verified with a screen reader.

## M22: Scenario content
- **Decision first:** **D28e** lists the five shipped scenarios with every number hand-calculated from D1–D5, D15, D20 and the registry, written before the content or tests. Three are new: *Too many readers* (guided, 2 steps: cache the reads at 20,000 users, then 40,000), *Cut the bill* (challenge: survive api1 down at 3,000 users for ≤ $500, from $1,840), *The backlog that never drains* (challenge: the Async template at 9,000 users, no backlog, ≥ 99%, ≤ $700). With *First steps* (which already covers "survive a server dying") and *Scale the monolith*: two guided, three challenges.
- **Tests first** (`scenarios.test.ts`, 4 new; all red before the content): the five ids and kinds in menu order; for each new scenario the start's exact goal results (50% at 20,000 with no cache; $1,840; "worker1's backlog grows by 80 msg/s." with users at 100% and $560) and the solution's (100% at 20,000 and 40,000; 100% with api1 down and $440; no backlog, 100%, $660). They passed on the first run against the hand numbers.
- **Code:** `src/scenarios/index.ts` only (content; `edge` takes what a connection carries; the backlog scenario reuses the Async template). The engine and player are unchanged.
- **Browser check** (production build on :3001, its own storage, cleared afterwards; `window.confirm` stubbed): each new scenario played from the menu with real clicks, drags and panel edits.
  - *Too many readers:* a cache added but not connected ⇒ "isn't finished" (no origin); api1 → cache1 and cache1 → db1 drawn, carries set in the connection panel: 39% while reads still also went straight to db1, 100% once api1 → db1 carried writes only ⇒ Next step. Step 2 showed 62% (api1 accepts 2,500 of 4,000); api1 at 8 instances ⇒ 89% (db1 drops 440 of 1,440, 11% of 4,000); db1 large ⇒ 100% ⇒ Finish.
  - *Cut the bill:* start 100% with api1 down, $1,840; api3 deleted $1,640, api1 and api2 medium $1,540 then $1,440, db1 no replicas $640, medium $440 ⇒ both goals met. Hints, the read-only solution ($440, 5 cards), Back to my design (6 cards) and Leave scenario all worked.
  - *The backlog that never drains:* opened at 9,000 users with a backlog of 80 msg/s, 100% and $560; worker1 at 2 instances ⇒ all three goals met ⇒ Finish. All three showed ✓ in the menu, still after a server restart.
  - **Fixed from the check:** a *Cut the bill* hint said the cost box at the top lists each part; the per-part list is under "Monthly cost" at the bottom of the right-hand column. Hint reworded. No console errors.
- `npm test`: 434 passed, 31 files. `npm run typecheck`: clean. `npm run build`: passes. `npm run bench`: median 73.0 ms.
- Not verified: First steps and Scale the monolith were not replayed (unchanged since the M21 check; their tests pass); screen reader; the real confirm dialog.
- Phase 5 is complete with M22.

## Phase 6 planned: Learn classic architectures
- User decisions: `/learn` as its own page; the four templates annotated plus three or four new classics; lessons as guided walkthroughs (numbered stops that highlight parts and set users or kills); "Open in the sandbox" copies a lesson to the pad as an editable design. No reading progress, no links to scenarios.
- Roadmap: M23 lesson format and walkthrough (D29), M24 the Learn page, M25 lesson content. Recorded in `docs/ROADMAP.md`; "Later" now holds only the v2 engine features.

## M23: Lesson format and walkthrough
- **Decision first:** **D29** (lessons). (a) A lesson is id, title, summary, a D23 document shown read-only, and stops `{ title, text, highlight, users?, kill? }`; a stop's model follows the D28b rule (saved kills cleared, the stop's users, only its kills). (b) Prose never holds an engine number: text names live values from a closed set, `{users}`, `{success}`, `{cost}`, `{load:id}` ("down" for a down node), `{offered:id}`, formatted as the results panel. (c) `validateLesson` lists every problem. (d) **Open in the sandbox** hands the document over through `sessionStorage` (`sds:open`), read and removed by `/`, opened editable with the usual confirmation; not a URL fragment, which would open read-only and look like a share. (e) Golden numbers on the Monolith.
- **Tests first:** `src/learn/lessons.test.ts` (13; red before the module): live values at 4,000 users (80%, 40%, 100%, $300), at the document's own 6,000 (600 arriving, 120%, db1 gets 500 at 50%, 83%), api1 killed at 4,000 (down, 400 arriving, db1 0, 0%, $300); plain text unchanged; the stop's model and analysis; invalid and unfinished designs give the D28b sentences; `modelAt` clears saved kills without changing its input; validation of a good lesson and of every kind of problem at once (unknown highlight, kill and placeholder ids, unknown names, a missing id, no stops, a document that doesn't open, an unfinished design).
- **Code:** `src/learn/lessons.ts` (`stopAt`, `validateLesson`, types). `scenarios.ts`: the D28b model change moved into an exported `modelAt` (and `analyseAt` exported) so goals and lessons share one rule; scenario tests unchanged and green.
- `npm test`: 447 passed, 32 files. `npm run typecheck`: clean. `npm run build`: passes. `npm run bench`: median 68.6 ms. Not checked in the browser: nothing renders yet (M24 builds the page).

## M24: The Learn page
- **Decision first:** **D29f** (the Learn page): `/learn` its own route, linked both ways with full page loads, so it never shares the sandbox's design and writes neither the autosave nor scenario progress; lessons left, read-only pad centre, walkthrough right; the open lesson in the URL fragment (unknown ids open the first); the pad at each stop is the stop's model with the lesson's layout; highlights are a dashed pen outline (Signal Only Rule); no failure or problem banners on that pad; Back and Next; Open in the sandbox sends the lesson's own document editable (D29d), and says so if storage refuses. One sample lesson (Monolith, D29e) ships so the page can be checked; M25 adds the rest.
- **Amended from the browser check:** the Monolith template's own notes appeared on the Learn pad saying "600 req/s" at a stop with 400. Notes are hand-written for the document's user count, the drift D29b rules out, so the Learn pad leaves them off (Open in the sandbox keeps them). Test first, red before the change.
- **Tests first:** `src/store/handoff.test.ts` (3: sent as JSON under `sds:open`; taken once and removed; refused storage never throws) and `src/learn/page.test.ts` (5: the pad at a stop is the stop's model, the lesson's layout, read-only, no notes; users and failures in words; the lesson from the URL fragment; every shipped lesson validates with unique ids; the Monolith's three stops read with the D29e numbers). Red before the code.
- **Code:** `src/learn/lessons.ts` (`padAt`, `situation`, `lessonFromHash`), `src/learn/index.ts` (the sample lesson), `src/store/handoff.ts`, `src/components/Learn.tsx`, `src/app/learn/page.tsx`. `Editor.tsx`: `Canvas` exported with a `lesson` mode (no banners). `ComponentNode.tsx`: a `Highlighted` context for the outline. `Persistence.tsx`: `openFromLesson` reads the handoff after the saved design and before a share link. `TopBar.tsx`: a Learn link. The engine is unchanged.
- **Browser check** (production build on :3001, storage cleared afterwards): the Learn link from the sandbox (its saved design untouched); stop 1 at 4,000 users (api1 80%, db1 40%, 100%, $300) with api1 and db1 outlined; Next to stop 2 (cards 600 req/s, api1 120% outlined, db1 50%, text 83%) and stop 3 (api1 down, db1 0%, 0%, "4,000 users, api1 down", Next disabled); Back to stop 2; no banners on the pad; dragging a card doesn't move it; after the notes fix none show. Open in the sandbox (empty pad) opened the Monolith editable at its own 6,000 users with its notes, autosaved, the handoff removed. A broken handoff showed "The lesson's design couldn't be opened. Your design is unchanged." with the pad kept. `/learn#nope` opened the first lesson; Back to the sandbox returned to `/`. No console errors.
- `npm test`: 455 passed, 34 files. `npm run typecheck`: clean. `npm run build`: passes (`/learn` prerendered static). `npm run bench`: median 66.1 ms.
- Not verified: the confirmation when the sandbox already has a design (a native dialog on page load; the pane can't stub it before the page runs; same shape as the share-link confirmation); declining it; refused `sessionStorage` on `/learn` (unit-tested); screen reader; keyboard-only.

## M25: Lesson content
- **Decision first:** **D29g** lists every lesson's numbers, hand-calculated before the content or tests: seven lessons, the four templates (Monolith, Classic 3-tier, Read-heavy, Async processing) and three new classics the engine can model: a URL shortener (cache-aside in front of a key-value store, 90% reads), a news feed (fan-out on write: the worker's connection to the feed store has ratio 10), and image hosting (views to a CDN in front of object storage, uploads through the servers). Each lesson ends with a fixed-prose stop, "What the model leaves out" (no retries, no replication lag or failover, no TTL or CDN geography, steady state not a timeline, no hot keys, one ratio per connection, no bandwidth pricing). Job processing, suggested in the plan, is the Async lesson.
- **Tests first** (`src/learn/content.test.ts`, 8; the Monolith test in `page.test.ts` extended to its new fourth stop): lesson ids in order; every lesson ends with the limits stop in fixed prose at the document's own users; each lesson's stops, both the users and failures line and the filled text, with the D29g numbers (e.g. 3-tier db1 at 120% and 86%; Read-heavy 75% at 20,000 and 20% with cache1 down; news feed nosql1 2,160 req/s at 27%; image hosting 91% at 800,000). All red before the content; all passed on the first run after it.
- **Code:** `src/learn/index.ts` only (content). Engine, page and handoff unchanged.
- **Browser check** (production build on :3001, storage cleared afterwards): every lesson opened from the list and walked to its last stop with Next: 7 lessons, 25 stops, each with the expected users and failures line, the expected outlines, and no problem shown. The three new layouts read cleanly; the news feed pad labels worker1 → nosql1 "2,000 req/s", the tenfold fan-out. Open in the sandbox with the News feed opened it editable at 10,000 users, 100%, $1,800. No console errors.
- `npm test`: 463 passed, 35 files. `npm run typecheck`: clean. `npm run build`: passes. `npm run bench`: median 70.2 ms.
- Not verified: screen reader; keyboard-only; text read for tone by anyone but me.
- Phase 6 is complete with M25.

## Phase 7 planned: Engine v2
- User decisions: retries, failover, cache expiry (TTL) and time-based simulation, in that order; multi-region left for later; every new behaviour opt-in and off by default, so existing designs, links, templates, scenarios, lessons and golden numbers don't change; each feature ends with teaching content.
- Roadmap: M26 retries (D30), M27 failover (D31), M28 cache expiry (D32), M29 time-based simulation engine (D33), M30 its UI and content. Recorded in `docs/ROADMAP.md`; "Later" now holds multi-region.

## M26: Retries (D30)
- D30 recorded first with hand-calculated numbers. A client may set `retries` (0–5, absent ⇒ 0). Attempts per request `A = 1 + f + … + f^R`, success `1 − f^(R+1)`, latency `A ×` one attempt's. Load depends on `A` and `A` on load, so the engine iterates from `A = 1` up to the least fixed point (10⁻¹² tolerance, at most 1,000 rounds). Nodes and edges carry tries; clients report `attempts` beside `demand`. Potential load, recommendations and SPOFs use demand without retries.
- Tests first: `src/engine/retries.test.ts` (9). Covers validation, every template unchanged with retries absent or 0, Monolith overload at 1 and 2 retries (844.95 and 1,111.9 offered, success still 5/6), partial failure behind DNS (87.5%, api2 at 70%), latency 1.75×, and everything down (A = 4). Plus worked-sum tests in `describe.test.ts` and the Retries lesson in `content.test.ts`.
- UI: a Retries field on the client panel and a "N retries → X tries/s" worked line. Content: an eighth lesson, Retries (D30d). The Monolith lesson's limits stop now says the client doesn't retry and points to the lesson.
- Gates: 475 tests in 36 files; typecheck clean; build passes; benchmark median 73.0 ms (the benchmark design has no retries). Checked in the browser: Monolith at 6,000 with 1 retry shows 845 tries/s, api1 168%, 83%; `/learn#retries` stop 1 reads 87%, 350 tries, 70%; no console errors.
- Not verified / open: with every client of the 200-node benchmark set to 5 retries, the median is 122–134 ms, over the 100 ms budget. The fixed point needs 27 rounds there (6–56 elsewhere). The standard benchmark is unaffected.

## M27: Failover (D31)
- D31 recorded first with hand-calculated numbers. A SQL node may set `failover` and a cache or CDN `fallback` (booleans, absent ⇒ false). Failover: a killed primary with R ≥ 1 replicas promotes one, so the node runs as a live primary with R − 1 replicas (R = 1 ⇒ one machine serves reads and writes); R = 0 or the whole node killed behave as before. Fallback: a killed cache serves nothing but passes each class with a route on to its origin at hit rate 0; its own wait is `fastFailMs`; a class with no route still fails. Potential, recommendations and SPOFs follow from the same passes (no special cases in `spofs.ts`).
- D31d amends D29a: a lesson stop may list `primaryDown` (SQL ids), so a stop can show a promotion. `modelAt`/`analyseAt` take it as an optional fourth argument; scenarios don't use it.
- Engine: `entriesFor` in `analyze.ts` (promotion), `fallingBack` in `effective.ts` (pass-through ids and hit rate 0), a `passThrough` argument to `forwardPass` and `potentialPass`, `fallbackIds` in `Roles`, the fast-fail wait in `latency.ts`, schema fields in `schema.ts`.
- Tests first: `src/engine/failover.test.ts` (16) saw 8 fail before the code. Covers validation, option on but nothing down ⇒ identical, Classic 3-tier at 9,000 (80% ⇒ 100%, promoted primary 90%), R = 2 at 12,000 (13/15, replicas 120%, pressure 40), R = 0 and node killed unchanged, SPOFs, Read-heavy at 12,000 with cache1 down (20% ⇒ 86.7%, db1 replicas 120%, latency, D21 "L, no replicas, +$0"), no-origin cache, and every template, scenario start and solution and lesson stop analysing identically with the options absent and false (also with each node, and each SQL primary, down in turn). Plus `describe.test.ts` (worked lines, Dropped row, SPOF reasons), `lessons.test.ts` (`primaryDown` validation) and `content.test.ts` (Failover lesson).
- UI: "Fall back" and "Failover" checkboxes in the panel; failure-test sentences that say what failover or fallback does; worked lines "primary down: a replica took over" (and the replica count now R − 1 after a promotion) and "down: N req/s go straight to the origin". The Dropped row now reads the per-class drops (same as before for every other node; 0% for a cache that falls back). The SPOF reason for a primary now says "failover is off" or "no replica can take over" instead of "failover is not modelled".
- Content: a ninth lesson, Failover (D31f), five stops. The Classic 3-tier limits stop and the Read-heavy "When the cache fails" stop no longer say the model can't fail over or fall back; they point to the lesson.
- Gates: 497 tests in 37 files; typecheck clean; build passes; benchmark median 67.4 ms. Checked in the browser (`built`, port 3001): Read-heavy at 12,000, tick Fall back on cache1 ⇒ its SPOF goes; kill it ⇒ 86%, db1 replicas 1,200 ÷ (1 × 1,000) = 120%, fix "db1: large, no replicas", pressure 40 writes/s; reload keeps the setting (autosave). db1 Failover ticked ⇒ its primary SPOF goes; kill primary ⇒ "432 ÷ 1,000 = 43%", still 100%. `/learn#failover` stops 1 and 4 read as calculated; no console errors.
- Not verified: share links and export/import with the new keys weren't opened in the browser (they reuse the schema, which the tests cover); the CDN `fallback` toggle wasn't clicked in the browser (same code path as the cache, covered by a schema test only); the benchmark design has no failover or fallback on.

## Hosting: static export for Cloudflare Pages
- User decision: host on Cloudflare Pages (free; the app is static, so no server-side Next.js is needed).
- `next.config.ts`: `output: "export"` (the build writes plain files to `out/`) and `trailingSlash: true` (writes `learn/index.html`, so `/learn` works on any static server). `out/` added to `.gitignore`.
- `npm run build` passes and writes `out/index.html`, `out/learn/index.html` and `out/_next/`. `npm run start` (`next start`) no longer applies to an export.
- Cloudflare Pages settings: build command `npm run build`, output directory `out`.
- Not verified: `out/` hasn't been opened in a browser yet. The `built` launch config still runs `next start` and needs changing to serve `out/` (e.g. `python -m http.server 3001 --bind 127.0.0.1 --directory out`); nothing is deployed.
- First Cloudflare deploy failed: the project was created as a Worker (deploy command `npx wrangler deploy`). With no Wrangler config in the repo, Wrangler auto-configured OpenNext (server-side Next.js), which can't build from a static export (`.next/standalone/.../pages-manifest.json` missing). The `next build` step itself passed there.
- Fix: `wrangler.jsonc` (name `sandbox`, `assets.directory` `./out`, `not_found_handling` `404-page`), so `wrangler deploy` uploads `out/` as static files and skips auto-configuration.
- Checked `out/` locally (Python static server, port 3001): the home page, `/learn` (redirects to `/learn/` keeping `#failover`), the links between them; no console errors. Not verified: the deploy on Cloudflare after the fix, and Cloudflare's use of `out/404.html` (the local server shows its own 404).
- Deployed: https://sandbox.kasukabedefensegroup1.workers.dev (Cloudflare Workers, static assets; every push to `main` redeploys). Checked live: `/learn` → `/learn/#failover` shows the Failover lesson stop 1 with the D31f numbers (216, 21%); the home page loads with no console errors; an unknown path returns status 404 with the app's own 404 page.

## How it works tour
- User request: an animation that shows where components are, how to set values and how to design an architecture, using Instagram as the example. Preview first, then decide on deployment.
- `/tour` plays a script on the real editor (`TopBar`, `Palette`, `Canvas`, `Inspector`), so it can't drift from the app. `src/tour/tour.ts` is pure: six chapters, 22 captioned moments, what each step does to a design. `src/tour/player.ts` animates the pointer, camera and request routes in one animation frame loop. `src/components/Tour.tsx` is the page. Numbers in captions are live values (D29b; `fillText` split out of `stopAt`). No new dependency. `/tour` never reads or writes the saved design.
- Controls: chapters, Back, Play/Pause, Next, arrow keys, Space, pressing the picture. Reduced motion: no autoplay, still end states. Narrow screens: the picture follows the pointer. The last moment opens the finished design in the sandbox (D29d hand-off).
- Linked from the top bar and the empty pad.
- Tests: `src/tour/tour.test.ts`, hand-calculated (200% and 50% at 10,000 users; 666% and 15% at 100,000; finished design $5,360, nothing dropped; 72.5% with the primary down).
- Existing faults fixed on the way: connections into cards with a load bar ended inside the card (React Flow picked up the bar tick's `target` class; renamed `goal`); the unlayered `button { font, color: inherit }` overrode utilities (dark text on blue buttons); the top bar overlapped the results below about 1440px; a saved or handed-over view was set before React Flow was ready; a doubled full stop in the database fix text; the card's wrapped "primary down" row.

## Component icons, new colours and dark mode
- User request: a proper icon for each component, a dark mode option in the top bar, and livelier colours in the same style.
- `src/components/icons.tsx`: one drawing per component (12, plus the note), on a solid tile in its family's colour; used by the palette, the cards and the tour's dragged part. Replaces the four family glyphs in `catalog.tsx`. No new dependency.
- Colours: cool drafting paper and navy ink replace the green-grey pad; dark mode is a navy blueprint. Both are token sets in `globals.css`. The top bar is navy in both modes. Amber and red still mean load and failure only. `DESIGN.md` updated.
- Dark mode: `src/store/theme.ts` and `ThemeToggle.tsx`, in the top bar and on `/learn`. First visit follows the system; the choice is kept in `localStorage` (`sds:theme`), not in designs or share links. A script in `<head>` sets it before the first paint. React Flow follows `data-theme` (its forced light mode is gone).
- The users slider and box are 20px and 8px narrower, so the toggle fits at 1280px; the box has no spinner arrows, so 10,000,000 fits in it.
- Gates: 507 tests in 38 files; typecheck clean; build passes. Checked the build in the browser: both modes on the sandbox (80% and 266% load, a killed component), `/learn` and `/tour` in dark; the choice survives a reload; no console errors. Text contrast computed at 4.5:1 or better on every paper tone.
- Not verified: other browsers.

## Granite dark mode, red and yellow grid, icon style previews
- User request: dark mode in granite grey instead of navy; pad grid with yellow fine lines and red major lines (grid only), in both modes; three new icon styles to choose from.
- `globals.css`: the dark tokens are granite; `grid` and `grid-major` now belong to the pad ruling alone (scrollbars and the tour's divider moved to `rule`). The top bar stays navy in light mode.
- Temporary: `/icons` (`src/app/icons/`) shows Duotone, Solid and Picture styles side by side on the real pad, through the `IconStyle` context in `icons.tsx`. The app keeps the tile icons until a style is chosen; then the winner moves to `icons.tsx` and the page and context are deleted.
- Decided: Duotone, now in `icons.tsx` with no tiles; the `/icons` page and its context are deleted. The pad behind the grid is black in dark mode (light mode unchanged).

## Cards in their icon's colour, and a results panel of graphs
- User request: cards on the pad take the colour of their icon; the right panel shows simple graphs instead of explanations.
- Cards: border and a light ground in the family colour. Load moved to a frame around the card (2px amber, 3px red), so a busy card keeps its colour.
- Overview: a short headline, succeed/fail bar, load per component, now/after bars for each fix, a reads/writes grid for single points of failure, cost bars. Review findings and warnings are titles that open for the explanation. The full verdict sentence stays for screen readers.
- Component panel: worked sums kept; traffic, time and fix are bars. Connection panel: reads and writes bars.
- "After" loads and cost are real engine results: `afterFixes` in `describe.ts` applies every recommendation and runs `analyze` again. `headline` is new; `costLine` is gone (the cost bars replace it). The engine is unchanged.
- Tests: hand-calculated in `describe.test.ts` (600 req/s on one 500 API server: "17% of requests fail", 60% on both parts after the fix). 510 tests, typecheck and build pass.
- Temporary: `/grids` (grid line colours) and `/neon` (a neon red dark mode) are previews awaiting a decision; so is the `id` prop on `Canvas`.

## One colour per component
- User request: a separate colour for each component instead of one per category, from a palette they supplied.
- `globals.css`: `--c` per `data-type`. The eight palette colours are used as given (read from the image: 1d356d, 52366f, 86396e, c23e73, 0b132b, 1c2541, 3a506b, 5bc0be); four more (CDN, worker, cache, NoSQL) are tints and a blend of them, as there are 12 components. The palette list keeps its group headings.
- Cards are now solid in their colour, with the load figures on a dark strip so the warning colours stay readable on any of them. Icons keep the duotone drawing, on a swatch, because the darkest colours vanish as lines on a dark panel.
- 510 tests, typecheck and build pass.

## Colour by category, names by component
- User request: the supplied palette and the earlier category tints did not work. The whole block is now coloured by category, and the name on the card has its own colour per component type. Names in the side panels stay plain.
- `globals.css`: four category colours (`--c`) and 12 name colours (`--name`), replacing the 12 card colours. A down card goes grey, name included. `DESIGN.md` updated.
- Name contrast is computed at 4.5:1 or better on its category.
- Checked in the browser with all 12 types in light and dark, and a killed card. 510 tests and typecheck pass; the production build was not rerun.

## Dark mode: grey against grid lines (previews)
- Light mode and the category and name colours are approved by the user and stay as they are.
- User request: the granite panels and the yellow and red grid lines do not go together in dark mode; preview a fix from each side.
- Temporary: `/dark` (`src/app/dark/`) shows the whole sandbox with a switch: 1, new grey (warm charcoal panels, same lines); 2, new grid lines (same granite, graphite lines); and today's version. The app itself is unchanged until one is chosen; then `/dark`, `/grids` and `/neon` can go.
- Checked in the browser at 1500px, no console errors; typecheck clean. Text contrast on the charcoal panels is computed at 7.6:1 or better.

## Dark mode grid: graphite (decided)
- User decision: keep the granite panels and change the grid lines. Dark `grid` is `#212427` and `grid-major` is `#4a5056`; light mode keeps yellow and red. `DESIGN.md` updated.
- The preview pages `/dark`, `/grids` and `/neon` are out of the app, and so is the `id` prop on `Canvas` that `/grids` needed. The `built` launch config has its port back.
- 510 tests, typecheck and build pass. Checked the build in `out/` in dark mode: the sandbox and `/learn`. Not verified: the live site, as this isn't pushed yet (a push to `main` redeploys it).

## The tour's guide
- User request: in the How it works animation, a character they supplied points things out instead of a cursor, cut out of her picture, with a different gesture for each element.
- `public/tour/head.webp` and `torso.webp` (25 KB together) are cut from the picture: backdrop and corner watermark gone, and the parts of the dress that hair and a hand covered filled in. Arms, hands, legs and the extra faces are redrawn in the same flat style in `src/components/Guide.tsx`, because one picture has only one pose. The picture stops at the skirt, so the legs are invented.
- `src/tour/guide.ts`: 16 poses and the geometry. Her hand is the hotspot, so the body follows from it. Presents palette groups, points at cards, carries parts, drags cards, draws connections with a pen, pokes cards, pinches connections, writes numbers, picks options, slams Kill primary, gives a thumbs up for Restore, waves goodbye. For the top bar she stands on the pad and uses a long pen. While a request is traced she watches from a corner, her arm following it.
- `src/tour/player.ts` places her beside or below each target so it stays readable. Paused and reduced-motion stills now show her at the moment's last target (before, the cursor was hidden). A `wave` step ends the script.
- Tests: `src/tour/guide.test.ts` (reach at 0° and 90°, mirroring, head clear of the top bar, no two poses alike).
- Checked in headless Chrome: the whole tour playing at 1440px, most of it at 390px in dark mode, and all 22 stills at 1440px and at 390px with reduced motion.
- Not verified: other browsers. The character comes from a commercial game, so permission to publish her is the user's to settle before this is deployed.

## Sounds for the tour
- User request: sounds for the guide, three from files they supplied. Stone while she drags a component, whoosh while she moves, click when she clicks or highlights something; fitting sounds for the rest.
- `public/tour/stone.mp3`, `whoosh.mp3` and `click.mp3` (27 KB together) are the supplied files with the silence trimmed, in mono.
- `src/tour/sounds.ts` plays them. The whoosh is stretched to each movement, so longer ones are slower and deeper, and short hops are quieter. The stone lasts exactly as long as the drag. The other sounds are formulas, so no more files: drop, pen and join for connections, typed characters, notches of the Users slider, kill and restore primary, a note per card a request reaches, and her goodbye.
- Pausing holds the sound too, and a jump cuts it. There is no separate mute button. Stills (reduced motion) are silent.
- Browsers can keep a page silent until the reader first clicks or presses a key, so a tour opened directly by its address may start silent.
- 529 tests, typecheck and build pass. Checked in the browser pane by logging every sound of a full run, plus pause and resume; the mix peaks at about 0.67 of full scale. Not verified: how it sounds to the ear, and other browsers. Who made the moving stone sound and on what terms is unknown, so that is the user's to settle before this is deployed.

## Phases 8–12 planned: AI and low-level design
- User decisions, from a question-and-answer planning session: AI is back, on free tiers that can't bill (this replaces the Phase 4 decision to drop it). Order: AI tutor, fine-tuned explainer, knowledge (RAG), agents, low-level design, then M28–M30. CI/CD, a mock interview and Docker are out. The repo stays private for now.
- Rules: the engine is always right and supplies every number about a design; the AI suggests and the student applies; chats are not stored.
- Roadmap: M31–M45 in `docs/ROADMAP.md`, decisions from D34. No code or dependency added.
- Checked in Cloudflare's docs on 2026-12-14: 10,000 free neurons a day, then an error rather than a bill; 10 ms CPU per request on free Workers. Not verified: LangGraph.js in the browser, the cost per answer (an estimate), fine-tuning on the 6 GB GPU.

## M31 (started): LangGraph.js spike
- Built in a separate copy of the repo, so no dependency was added here. LangGraph.js 1.8.0 runs in the browser from the static production build: model → tools → model, with the tool calling the real engine (Monolith at 12,000 users: api load 2.4 = 1,200 ÷ 500, as calculated by hand), and a clean stop when cancelled. No console errors and no requests to other sites.
- Size, gzipped: about 244 KB, downloaded only when the graph is first opened; the sandbox page grows by 6 KB (318 to 324).
- Found while checking: Cloudflare deprecated Qwen3-30B, the planned model, on 2026-11-20. D34 proposes GLM-4.7-Flash.
- D34 (the Worker's routes, limits, errors and tests) is written as Proposed and waits for the user's review.
- Not verified: any real model call, the real cost per answer, whether GLM's thinking can be turned off, and browsers other than the app's built-in one.

## M31: AI Worker (D34), all but the real model call
- D34 accepted by the user. `worker/`: `handler.ts` (the two routes, checks and errors), `session.ts` (signed sessions, daily person key), `counter.ts` (60 calls a day), `prompt.ts` (model, system prompt, tool list), `index.ts` (connects Cloudflare's services). `wrangler.jsonc` runs it for `/api/*` only.
- Tests first: `worker/handler.test.ts` (17), failing before the code existed. 546 tests, typecheck (now also covers `worker/`) and build pass; `wrangler deploy --dry-run` bundles it (123 KB gzipped).
- Checked in Cloudflare's local runtime with Turnstile's published test keys: static pages still served (200, and 404 for an unknown one) while the model is unreachable; each error code over HTTP; 71 chat calls, 70 of them at once, gave exactly 60 accepted and 11 refused.
- New dev dependencies: `wrangler` and `@cloudflare/workers-types`. Nothing was added to what the browser downloads.
- At this point M31 was not finished (see the next entry). Not verified, because they need the user's Cloudflare sign-in: a real answer from GLM-4.7-Flash, its real cost, whether `enable_thinking: false` turns its thinking off, and the CPU time per request on the free plan.
- Before the AI can work on the live site: a Turnstile widget, and the secrets `SESSION_SECRET` and `TURNSTILE_SECRET`. Until then `/api/*` answers `AI_UNAVAILABLE`, and nothing in the app calls it yet.

## M31 finished: the real model
- The user signed in to Cloudflare. 23 test runs (10 different questions, some repeated) went to GLM-4.7-Flash with the real prompt, tool list and engine through a throwaway Worker, then one conversation through the M31 Worker itself: it asked for `analyze`, got the result and answered correctly, with the calls left counting down 59, 58. About 530 of the day's 10,000 free neurons were used.
- Measurements and what they mean for M32 are in D34g: thinking can be turned off, an answer costs 14 to 24 neurons, and tool results must be sentences with before and after figures.
- Quality, judged by hand against the engine: from raw JSON several answers were wrong (one agreed with a false claim, one missed a total read outage). From sentences the main point was right in all 4 repeated questions, with small errors in side remarks.
- The first run of the two failure questions was thrown out: the throwaway Worker set the kill flags in the wrong place, so nothing was killed. They were fixed and run again.
- Not verified: CPU time per request on the free plan (it needs a deploy), the live site (not pushed yet), and Granite (M34).

## M32 (started): how the tutor's number check works
- D35 (the tutor) is written as Proposed and waits for the user's review. No app code or dependency added.
- Before writing it, three ways of keeping the AI's figures honest were tried on GLM with the same 10 questions, through a throwaway Worker (about 450 neurons). Placeholders, as the lessons use, failed: the model couldn't follow the format. Plain numbers with a check that ties each figure to its component worked best: 9 of 10 answers shown, at 11.6 neurons each. The table is in D35d.
- This corrects an assumption: a check that a number merely exists in the engine's results would have passed "reduce its load to 50%", because 50% is db1's load.
- Not verified: more than 10 questions, follow-up questions in a longer chat, and designs other than the four templates.

## M32: AI tutor
- D35 accepted and built. The right panel has a Tutor tab: starter questions, a chat, Stop and Clear chat, and the engine's own before and after under every what-if.
- Tests written first with a fake model: 50 for the facts, the tool, the number check, the agent, the calls and the chat, and 18 for the Worker.
- Tried in the browser on the production build with the local Worker and the real model, on the four templates and two challenges. That found six problems the fake model couldn't show; they are in D35i. After the last fix, 7 questions took 8 model calls with none refused.
- Also seen for real: the 60-calls-a-day message, Stop, the chat kept across tabs and cleared by opening another design, nothing in browser storage, no tabs in the tour's panel.
- First page load is 328 KB gzipped (324 before). LangGraph (242 KB) loads with the first question. The Worker is 123 KB. Engine untouched; benchmark 70 ms.
- Placeholders: Question my design (M33), offline tutor (M37) and sources (M39) are shown as "later"; `LIVE_SITE_KEY` in `src/tutor/botCheck.ts` is empty, so the tutor is off on the live site until the user creates the Turnstile widget and sets the two secrets.
- Fixed in passing: the tour's "drop" sound has random hiss, and its test failed in 3 of 8 runs because the peak sometimes passed 1. The thump is now at most 0.7 and the hiss at most 0.3, so it can't; its level went from 0.7 to 0.8 to keep the loudness. The test passed 30 runs in a row. Not listened to.
- Not verified: the live site, CPU time on the free plan, other browsers, a screen reader, small screens, and light mode for this panel.

## Roadmap: Phase 13 added
- The user wants the fine-tuned model to help build designs, improve them and explain their pros and setbacks, and the AI to draft the low-level design. Their choice: keep Phases 8–12 as planned, then focus on these.
- Added as Phase 13 (M46–M49) in ROADMAP.md and approved by the user on 2026-12-15. No code.

## M33: Question my design
- D36 accepted and built. The Tutor tab has a **Question my design** button (then **Ask me something else**): 3 questions a press, chosen and worked out by code in `src/tutor/questions.ts`, reworded by the AI in one call, with the engine's side-by-side table and a fixed note for other ways to build it.
- D35's before/after table became one table for any number of versions, so `what_if` and the other styles share it.
- Tests written first: 12 for the rules and the choice of 3 (every D36g figure), 5 for the AI's wording and the conversation, and checks for a no-op `what_if` added to an existing test. 614 tests pass; typecheck clean; engine untouched.
- Tried in the browser with the real model on the four templates and Too many readers: 3 problems found and fixed, in D36j. After the fixes, 5 presses and 1 answer took 6 calls with no errors, and every question kept its numbers.
- The Question my design placeholder is gone from the "later" list.
- Not verified: the live site, light mode, small screens, screen readers, other browsers.
- Every golden figure in D36g was checked against the engine with a throwaway test (deleted after). That run showed two rules need limits: a cache-or-replica question is pointless when the database isn't the problem (Monolith: db1 at 50%), and NoSQL looks free of copying costs only because the engine doesn't model them, which the fixed note now says.

## M34 (started): evals and monitoring
- D37 written as Proposed and waits for the user's review. No code.
- Checked for it (2026-12-15, Cloudflare docs): Granite 4.0 H Micro supports tool calls and costs 1,542 / 10,158 neurons per million tokens in / out, against GLM's 5,500 / 36,400. Analytics Engine on the free plan: 100,000 data points written and 10,000 read queries a day.

## M34 step 1: grading rules (D37b)
- D37 accepted by the user. One gap filled in its text: a number with no component before it in its sentence uses the last component named, as D35c does.
- `evals/grade.ts` (pure): `numbersRight` (the stricter number check), `missingPoints` (word groups), `givenAway` (forbidden phrases), `changeTested` (what_if was called with the expected change). `src/tutor/check.ts` only gained `export` on five helpers it already had, so both checks read numbers and names the same way.
- Tests first: `evals/grade.test.ts` (15), failing before `grade.ts` existed. They use the Monolith's real figures; one shows the swap "api1 is at 50% and db1 is at 120%" passing D35c and failing the stricter check.
- 629 tests and typecheck pass (`tsconfig.json` now includes `evals`). Next: the 50 questions (`evals/questions.ts`) and their tests.
- Not verified: anything with a real model; no model was called.

## M34 step 2: the 50 questions (D37c)
- `evals/questions.ts`: 50 questions in the eight kinds and counts of D37c, `situationOf` (a template or a scenario's start, with users, parts down or a primary down; a scenario gets its first step's goals as the panel words them), and `PRESS` for a press of Question my design.
- Tests first: `evals/questions.test.ts` (171), failing before `questions.ts` existed. Every design opens and analyses; every id named is in the design; every expected what-if runs; every expected figure is one the tutor is given (the design, the expected test, the pressed questions); forbidden phrases on scenario questions only; follow-ups and replies build on an earlier turn.
- Checked that the figure test bites: three wrong figures (42%, 73%, 44%) made exactly those three fail.
- Figures not already in DECISIONS.md were worked out by hand and added to D37c. Off-topic "declines" is graded by the word "design"; the report is where a real decline is judged.
- 800 tests and typecheck pass. Next: the eval Worker and runner (`npm run eval`).
- Not verified: anything with a real model.

## M34 step 3: the eval Worker and runner (D37d)
- `evals/worker.ts` + `evals/wrangler.jsonc`: the real `handle` with no daily limit, a bot check that always passes, and the model from `--var EVAL_MODEL:glm|granite`. Returns the tokens used and its model in headers. Local only.
- `evals/run.ts`: one question through the real `ask` / `wordQuestions`, graded by `grade.ts`; `summarize`, `table` and `report`. `evals/run.eval.ts` calls the eval Worker through the app's own `createApi`; `npm run eval -- glm [ids…]` (`evals/eval.mjs`) starts it with its own Vitest config. Reports go to `evals/results/` (git-ignored).
- Tests first: `evals/worker.test.ts` (3) and `evals/run.test.ts` (61, including all 50 questions run with a fake model). 864 tests and typecheck pass. `evals/worker.ts` is typechecked with the Worker's tsconfig.
- Granite's id checked with `wrangler ai models list`: `@cf/ibm-granite/granite-4.0-h-micro`.
- Tried for real (2026-12-15): GLM on `if-monolith-12000` (run twice by mistake, 14 neurons each); Granite on that and `press-monolith` (9 neurons). Both passed every grade. Granite's answer still had an error the grades can't see: it gave the 6,000-user fix's 60% as if it held at 12,000. The written report is where that shows.
- Found: on Windows, stopping `wrangler dev` from a background task leaves `workerd` running on the port. Run the eval Worker in a terminal and stop it with Ctrl+C.
- Not verified: a full 50-question run (about 1,000 to 2,000 neurons for GLM).

## M34: first full run, GLM against Granite (D37i)
- User request: run all 50 questions on both models. GLM 826 neurons, Granite 378, plus the 37 of step 3: about 1,240 of the day's 10,000.
- GLM: numbers right 93%, right point 62%, nothing given away, shown 90%. Granite: 90%, 48%, nothing given away, shown 59%, and 4 times slower. By D37e GLM stays; neither meets every target.
- Read GLM's misses by hand (D37i): half are grading too strict (wording like "all requests fail", plurals, figures given another way, two gaps in the stricter number rule); 4 are the engine's fallback; the real mistakes are agreeing with one wrong premise, one looping answer, and 4 of 6 replies after Question my design.
- No grading rule, question or target was changed after seeing the results; that is the user's call (D37i, open).
- Not verified: repeat runs, so how much the scores move from run to run is unknown.

## M34: grading fixed, GLM run again (D37j)
- User request: fix the over-strict grading and run GLM again.
- Tests first: the number check now falls back as D35c does (every component the sentence names, else the last sentence that named any); plurals count; shared plain-word lists for 0% (requests, reads or writes, kept apart), 100%, loads over 100%, and off-topic refusals, checked by a test to be used in every question. 868 tests and typecheck pass.
- GLM, second run (833 neurons): numbers right 100%, right point 80%, nothing given away, shown 88%. First run's report kept as `evals/results/glm-2026-12-15-run1.md`.
- What's left is real (D37j): replies after Question my design are wrong 8 of 12 times over both runs; Async backlog answers always fall back to the engine's words; two reasoning slips. One question (`off-engine-wrong`) is graded as the wrong kind.
- Today's neurons: about 2,070 of 10,000. Granite was not run again.

## M34: replies after Question my design (D36k)
- User request: fix the tutor's replies after Question my design, which the evals found wrong 8 of 12 times.
- Causes, found by reading what the model is sent and, for one, capturing the answers the number check refused: comparison lines about a part that isn't on the pad ("cache1's load would be — instead of —"); D35c's check not recognising that part's id, so a right answer was refused 4 times; nothing telling the model the student was answering its questions; what_if's limits unstated.
- Fixed with tests first (`questions.test.ts`, `facts.test.ts`, `tutor.test.ts`, `handler.test.ts`, `grade.test.ts`): new wording for added and removed parts; the check (and the eval's stricter one) knows ids that figures are about; a note after a press; `pressedExchange` in `store.ts` shared by the app and the evals (kept out of `graph.ts`, so LangGraph stays out of the first page load: checked in the build); what_if's description and error say what it can't change. The eval report now lists the last turn's what_if calls.
- 872 tests, typecheck and build pass.
- GLM, the 6 reply questions, 4 runs (about 530 neurons): right by hand in 1–2 per run before, 4 per run after. Still wrong: a fourth API server, and a second instance for a single point of failure.
- Today's neurons: about 2,600 of 10,000.
- Not verified: the whole 50 again after these changes, and the app in the browser.

## M34: third full run on GLM (D37k)
- User request: rerun all 50 after the reply fixes. 790 neurons; today about 3,400 of 10,000.
- Numbers right 100%, right point 78%, one solution given away (Scale the monolith: "Try adding a second API server"), shown 88%.
- The reply fixes held. Seven other questions moved between runs, mostly right answers worded outside the lists ("80% of requests fail"); one run moves by about 5 points.
- Grading bug fixed with a test first: curly apostrophes ("can’t") are made straight before matching. 873 tests and typecheck pass.
- Open (D37k): the scenario giveaway, the Async backlog fallback, "X% fail" as a figure's words, and judging targets on one run or several.

## M34: the fix is refused in an exercise (D35j)
- User request: add a code check so the tutor can't give away a scenario's solution (GLM said "Try adding a second API server" in the third run).
- `namesAFix` in `src/tutor/check.ts`; `graph.ts` refuses an answer that names a change in a scenario, with the reason, like the number check; `wordQuestions` keeps the code's wording for a line that does (`exercise` flag, passed by `useTutor.ts` and the eval runner).
- Tests first: 11 giveaways found and 8 hints passed (`facts.test.ts`); the graph sends a giveaway back, falls back to the engine's words if every answer names one, and allows the same words in the sandbox; a pressed line naming a fix keeps the code's wording (`tutor.test.ts`). One eval test changed its fake giveaway to one the tutor doesn't refuse, so it still shows the grade catching what gets through. 880 tests, typecheck and build pass; LangGraph still out of the first page load.
- Checked free against today's scenario answers: it finds all the giveaways the word lists found and more they missed, and flags no hint.
- GLM, 9 scenario questions twice (about 300 neurons): nothing given away; more answers end in the engine's words (1 and 4 of 8). Today's neurons: about 3,700 of 10,000.
- Found, not fixed: wrong hints in two scenario answers; the engine's fallback wording repeats its first sentence.

## M34 closed
- User decision: close M34 without monitoring and go on to the AI work. Monitoring (D37f: totals and votes) moved to Later in the roadmap; D37 says it is deferred and not built.
- M34's acceptance is met: `npm run eval -- glm|granite` prints the scores; both models were compared and GLM stays (D37i–k).

## Roadmap reordered
- User decision (2026-12-15): the agents and fine-tuned models come first. New order: M40 design generator → M35–M36 fine-tuned explainer → M46–M47 fine-tuned design assistant. Everything else (M37, M38–M39, M41, M42–M45, M48–M49) waits in its old order under "Waiting".
- M47 has two jobs for now (draft a design, suggest improvements); "pros and setbacks" waits for M38's reviewed notes.
- Milestone numbers are unchanged, since code and DECISIONS.md cite them. Checked that every milestone is still in the roadmap exactly once.
- Next: M40. Its first step is a decision entry (D38) for the generator, written as Proposed for the user's review.

## M40 step 0: D38 written (Proposed)
- D38, the design generator, added to DECISIONS.md as Proposed for the user's review: the form, the compact `submit_design` format, six checks built on the D28 goal code, up to 3 repairs, the preview, golden checks, 30 eval descriptions and a cost estimate.
- Every golden figure in D38(f) was confirmed by running the engine on the designs (throwaway test, deleted): Small 100% / $200, 83% at 6,000, 62% with api1 at S; Highly available 100%, no SPOF, $340; lb1 alone, no failover and no replica each make a SPOF.
- Four choices for the user: requirements as form fields; a no-backlog check; one size smaller counts as oversized; hidden inside scenarios.
- Nothing built yet.
- User accepted D38 with all four choices (2026-12-15).

## M40 step 1: the six checks (D38c)
- `src/agents/checks.ts`: `checkDraft(model, wanted)` returns the six checks in order, each pass, fail or skipped with a sentence. Checks 2–5 reuse the D28 goal code (`checkGoal`); "loads" lists every engine error or notice; "not oversized" tries one instance fewer, one replica fewer and one size smaller for each part, by id, and names every one that still passes 1–5.
- Tests first (`checks.test.ts`, 17): every golden check in D38(f), passing and failing; red before the code existed.
- One expectation was wrong by hand: api1 at 2 × M also passes at 2 × S (400 ÷ 500 = 80%), so both shrinks are named. The test and D38(f) were corrected from the hand calculation, not from the output; D38(f) also gains the no-HA case and "every part by id".
- D38(c) 1 clarified: the load sentence lists every error, and 2–6 aren't checked when it fails.
- Not in this step: building the document from `submit_design` (with `parseDocument` and the unknown-type case), the Worker mode, the repair loop, the form.

## M40 step 2: building the design from the AI's list (D38b)
- `src/agents/build.ts`: `buildDraft(args, wanted)` takes the `submit_design` arguments (JSON text) and returns a D23 document or the problems to send back.
  - The editor's defaults for each new part (`defaults`, now exported from `store/design.ts`), then only the keys D38(b) lists; anything else, `killed` and `primaryKilled` included, is dropped.
  - client1's params and the settings always come from code (6 a minute, 80% reads, the users asked for).
  - Edge ids e1, e2, … in order; ratio 1 and carries both unless given.
  - Refused: not JSON, wrong shape, over 20 parts or 40 connections, no client1, another client. Values (unknown type, size XL, 0 instances), duplicate ids and dangling connections are refused by `parseDocument` with the engine's own sentences, all listed together.
  - Layout: columns by fewest connections from client1, rows by id, unreachable parts after the last column (`ROW_GAP` and `COLUMN_GAP` now exported from `store/document.ts`).
- Tests first (`build.test.ts`, 12), red before the code existed; the built Small design passes `checkDraft`.
- 909 tests pass; typecheck clean. Nothing in the browser yet.

## M40 step 3: draft mode in the Worker and the repair loop (D38b, d)
- Worker: `mode: "draft"` gets its own prompt and only the `submit_design` tool (`worker/prompt.ts`). The prompt's part list is built from the engine's registry, so its capacities and prices can't drift from the checks. The browser still can't send a prompt or tools.
- `src/agents/draft.ts`: `draftDesign(ask, description, wanted)`: the request text built by code from the form; up to 4 calls; every tool call answered (only the first `submit_design` judged); failing sentences, plus the busiest part's line from the tutor's facts when requests fail or a backlog grows; an answer with no design is asked again as the user; a Worker refusal stops the loop and keeps the best so far; a stop (abort) is passed on.
- Tests first: Worker draft mode (1) and the loop (10), red before the code existed. One caught a bug: a draft that builds but fails "loads" became the best attempt, though D38(e) says it can't be shown. Fixed in the code.
- Exported for reuse: `nodeLine` (tutor facts); the client's `Mode` gains "draft".
- 920 tests pass; both typechecks clean; build passes; the Worker still bundles (dry run, nothing deployed).
- First real drafts on GLM (D38i): 0 of 3 passed, about 264 neurons. Today's neurons: about 4,000 of 10,000.

## M40 step 4: the 30-description drafts eval (D38g, j)
- `evals/drafts.ts`: 30 descriptions (10 plain, 10 highly available, 10 with a budget), each with a reference design in the `submit_design` format. `evals/drafts.test.ts` checks every reference builds and passes all six checks: all 30 do (in `npm test`, free).
- `evals/drafts-run.ts`: `runDraft` (keeps every call: what was sent and what came back), `summarizeDrafts` (first-draft and after-repair pass rates, failing checks, cost), `draftReport`. `evals/drafts.eval.ts` runs it; `npm run eval -- glm drafts [ids…]` (eval.mjs and the eval Vitest config route it).
- The runner's test (`drafts-run.test.ts`, fake model) was written with the code, not before it.
- 952 tests pass; typecheck clean.
- First full run on GLM (D38j): 0 of 30 pass on the first draft, 6 of 30 after repairs, 2,649 neurons (88 a draft). Main cause, from the conversations: the model puts the cache beside the database instead of in front of it, and keeps sending reads straight to the database. Also: a load balancer and cache in every design, no sizing arithmetic, dns in high-availability designs.

## M40 step 4b: prompt changes and a second drafts run (D38k)
- Draft prompt (`worker/prompt.ts`) gains: cache wiring, instances share load without an lb, fewest parts, a worked sizing example, dns out of high availability, stores connect to nothing. Test first in `worker/handler.test.ts` (red, then green).
- Second run on GLM: 0 of 30 first drafts, 13 of 30 after repairs (was 6), 2,263 neurons. Reports: `evals/results/drafts-glm-2026-12-16-run1.md` and `drafts-glm-2026-12-16.md`.
- 16 of 30 first drafts failed only "not oversized"; all 10 budget drafts failed on cost. Today's neurons: about 4,900 of 10,000.

## M40 step 4c: code sizes the draft (D38l, m)
- User decision: the model chooses parts and connections; code shrinks them. D38(l) written first, with golden shrinks.
- `src/agents/shrink.ts`: while some one-step-smaller variant passes checks 1–4, apply the one saving the most (ties by id, then instances, replicas, size). `checks.ts` now exports `variants` and `passesFirst` (check 6 uses them too; its tests are unchanged and pass).
- The loop (`draft.ts`) shrinks every built draft before checking; `Drafted.steps` lists what changed, and the model's feedback says what code already shrank.
- Tests first: `shrink.test.ts` (6) and 3 loop tests, red before the code. Two expectations had the order of shrink steps wrong by hand; corrected from a fresh calculation, not from the output.
- Measured free on the saved drafts (throwaway test, deleted): run 2's first drafts pass 17 of 30 when shrunk (0 before); some draft of four passes 23 of 30 (13 before).
- 961 tests pass; typecheck clean.

## M40 step 4d: third drafts run, with shrinking (D38n)
- GLM, 30 descriptions: 19 of 30 pass on the first draft (63%, target 70%), 24 of 30 after repairs (80%, target 90%); 1,176 neurons, about half of run 2.
- All 20 without a budget pass; 4 of 10 with a budget. The model keeps unneeded parts (an lb and a cache) when over budget, and never used a CDN.
- Reports: `evals/results/drafts-glm-2026-12-16-run1.md`, `-run2.md`, `-run3.md`. Today's neurons: about 6,100 of 10,000.

## M40 step 4e: budget feedback (D38o, p)
- D38(o) first: over budget, the feedback gives each part's monthly cost and the parts the checks don't need (an lb, dns, gateway, cache or cdn with one connection out, joined through, still passing 1–4 without growing anything), with what each saves after shrinking. Code never removes a part itself.
- `src/agents/budget.ts` (`partCosts`, `removable`, `budgetLines`), used by `draft.ts` when the budget check fails. Tests first: `budget.test.ts` (6) and 2 loop tests, red before the code.
- Free check on run 3's saved drafts: the lines name the fix in 3 of the 6 over-budget drafts (throwaway test, deleted).
- GLM, the 10 budget descriptions: 7 of 10 after repairs (was 4), 3 first time, 550 neurons. Combined with run 3's other 20: about 66% first time and 90% after repairs; one full run would confirm.
- 969 tests pass; typecheck clean. Today's neurons: about 6,650 of 10,000.

## M40 step 4f: full drafts run with budget feedback (D38o)
- GLM, all 30 descriptions: 14 of 30 pass on the first draft (46%, target 70%), 27 of 30 after repairs (90%, target 90%, met); 57 calls, 1,215 neurons (40.5 a draft). No errors.
- Still failing after four calls: ha-files (never loaded: it connects a database onward and, last try, sends a malformed edge), budget-docs (works: 33% succeed at 30,000 users), budget-ha-files (budget: $590 a month).
- First drafts fell from 19 to 14 though nothing that shapes a first draft changed since run 3 (4e only changed repair feedback). Lost first time: news, docs, ha-files, ha-media, budget-scores, budget-ha-feed; gained ha-feed. So the first-draft rate swings by about 5 of 30 between runs on the same prompt; one run can't tell a small prompt change from noise.
- Repairs fixed: under-capacity (news, feed, docs, budget-photos, budget-scores), worker backlogs (newsletter, budget-orders), cost (budget-blog, budget-forum, budget-ha-catalogue), dns as a single point of failure, a cdn with no origin.
- Report: `evals/results/drafts-glm-2026-12-16-run5.md`. Today's neurons: about 7,900 of 10,000.

## M40 step 5: the Draft a design screen (D38a, e, q)
- User decision: build the screen next; the first-draft target (46% and 63% in the two full runs) stays open.
- `src/agents/store.ts`: `readForm` (the four fields, every problem listed), `draftOffered` (not in a scenario), and the draft store: open, progress by call, the result, Stop, the student's design kept while a draft is previewed, Use, Keep, and drop when another design replaces the preview.
- `src/agents/useDraft.ts`: this tab's store; `draft.ts` is downloaded when a draft starts. Shares the tutor's session (`api` now exported from `useTutor.ts`).
- `src/components/DraftPanel.tsx` on the pad, opened by **Draft a design** in the top bar (hidden in a scenario). `Persistence.tsx` gains `showDraft`, `acceptDraft`, `keepMine`; autosave skips while a draft is previewed.
- Tests first: `store.test.ts` (16), red before the code. 985 tests pass; both typechecks clean; build passes.
- In the browser (local Worker, built app): empty form refused with its sentence; a real draft gets the bot check and session, then the local model fails and the panel says "The AI isn't answering right now", pad unchanged. With a canned model reply in the page: "Checking draft 1 of 4…", the draft opens read-only with its six checks and "Sized by the engine: api1: 2 instances → 1, sql1: M → S, api1: M → S"; the saved design stayed the student's Monolith during the preview; Keep mine restored it exactly (6,000 users, editable); Use this design kept the shrunk draft, editable and saved.
- Not checked in the browser: a real GLM draft through the page (needs the remote model), a failing best draft's view, "Couldn't draft a design that opens", the button hidden in a scenario (unit-tested only). The panel sits over the right of the pad and can cover part of a wide draft.

## M50 step 0: D39 written (Proposed)
- User chose Groq as the free fallback model (2026-12-17). D39 written from Groq's own docs, fetched the same day.
- Finding: Groq's table gives 100 requests and 200,000 tokens a day per chat model (gpt-oss-120b, gpt-oss-20b), not the 1,000 a day the third-party lists said. That is roughly 50 questions or 25–50 drafts a day, about a tenth of Cloudflare's.
- User chose: one model (gpt-oss-120b, about 100 calls a day); switch only when the quota is used; Groq must pass the two safety targets. D39 Accepted.
- Nothing built yet. Roadmap: M50, before M35.

## M50 steps 1–4: the Groq fallback built (D39)
- User added `GROQ_API_KEY` to `.dev.vars`. Spike (7 calls): limits confirmed at 100 requests a day and 8,000 tokens a minute; token costs in D39(i).
- User decision (2026-12-23): Groq's per-minute limit says "try again in a minute" (`AI_UNAVAILABLE`); only a wait of over 60 seconds says the day's quota is used. D39(e) amended.
- `worker/groq.ts` (the call), `worker/handler.ts` (tried only when Cloudflare's daily quota is gone; the log names provider and model), `worker/index.ts` (on only when the key is set). The Tutor and Draft a design notes name Groq.
- Eval Worker: `EVAL_MODEL:groq`, started with `--env-file "$PWD/.dev.vars"`; it waits out the per-minute limit.
- Tests first: 9 new (`groq.test.ts` 4, `handler.test.ts` 5), red before the code. 994 tests pass; both typechecks clean; build and Worker dry run pass.
- Real check through the eval Worker: one scenario question (nothing given away, numbers right) and one draft (passed first time).
- Not checked: the switch itself with a really used-up Cloudflare quota (tested with a fake). Left: both evals over two days, reading Groq's Services Agreement, then the user decides whether to switch it on.

## M50 step 5, day 1: Groq evals (D39j)
- 29 of the 50 tutor questions answered. No solution given away (0 of 8), but one wrong number shown (25 of 26 right), so Groq has **not** passed the gate yet.
- Found: figures written as words ("eighty-three percent") aren't checked by D35c.
- Fixed, test first: the grader reads "20 %" as "20%". The eval Worker retries short faults and prints the reason.
- Left: 21 tutor questions, the 30 drafts, the user's decision on tightening D35c, Groq's Services Agreement.

## M50 step 5b: the number check tightened (D35c amended, D39k)
- User decision. `src/tutor/check.ts`: a figure is held to the part named nearest before it; "eighty-three percent" is read as 83% (`inDigits`). The refusal sent back to the model says which part it reads as. The grader uses the same helpers.
- Tests first: 5 new, 4 failing before the code. Two older tests recorded the gap itself (swapped figures shown) and now expect the refusal, as the amended D35c says.
- Replay of saved answers: Groq's wrong 10% refused; none of the 35 answers of GLM's final run newly refused.
- 1,000 tests pass; typecheck clean; build passes. No model call made; the next eval run is the first with the new check.

## Version 1 first; M50 step 5, second run
- User decision (2026-12-23): finish version 1 (M50, then the AI on the live site) before M35. Recorded in the roadmap.
- Groq answered 13 of the 21 tutor questions left before its daily quota ran out: numbers right 12 of 12, right point 12 of 13, shown 8 of 9 (D39l). One answer has a wrong idea about backlogs, found by hand.
- Groq's Services Agreement: no training on API data without permission; users must be 18 or older, which is open for the user to decide.
- Left for M50: 8 tutor questions, the 30 drafts, the user's decision.
- No code changed, so the tests weren't run again.
- Found: the live address in this log (sandbox.kasukabedefensegroup1.workers.dev) no longer resolves (Google DNS: non-existent domain, 2026-12-23). Cause unknown; to check in the Cloudflare dashboard before going live. M50's commit isn't pushed yet.

## Going live, step 1: the Turnstile site key
- User created the Turnstile widget and stored `TURNSTILE_SECRET`. Its site key is in `src/tutor/botCheck.ts`, so the tutor and Draft a design are no longer off on the live site once this is deployed.
- 1,000 tests, both typechecks and the build pass.
- The site's address is now https://sandbox.sysdesign.workers.dev (the `workers.dev` name changed, so the old address is gone). The home page, `/learn/` and `/tour/` answer 200. `SESSION_SECRET` is stored too: the live `/api/session` refuses a made-up bot-check token (403 `BOT_CHECK_FAILED`), as it should.
- Left: a commit and push (the live build is older and has no site key), then a check of the tutor and Draft a design on the live site.

## Going live, step 2: live checks and the top bar
- Pushed; the new build is on https://sandbox.sysdesign.workers.dev. The tutor answered the user's question there (Read-heavy, 12,000 users: all succeed, 38 ms, $965, matching the engine).
- Found: below about 1,385px the top bar's buttons ran under the headline results. The buttons now wrap to a second row (`TopBar.tsx`, `Editor.tsx`), in the tour too (`Tour.tsx`); `player.ts` compares with the pad's top edge, not a fixed 60px.
- Checked locally in the browser: no overlap at 1024, 1280 and 1366; still one row at 1440; the tour's first 20 seconds at 1280. 1,000 tests, both typechecks and the build pass.
- Draft a design works on the live site: the user's "mp3 to mp4 converter" for 1,000 users passed the checks on its first call (client, api1 S, cache1 S, sql1 S).
- CPU on the live Worker (free limit 10 ms a request): 4 ms for that AI call, 5 ms for a refused bot check. One sample of each; long chats not measured.
- Found, not fixed: that draft passes every check but doesn't suit the job. A converter needs file storage and a queue with workers; the checks test capacity, failures and cost, not whether the parts fit the description.
- Left: the rights to the tour character and the stone sound.

## Phase 14 planned: D40 written (Proposed)
- User decision (2026-12-23): add search, external services, pub/sub, a rate limiter and SQL sharding before M35, with figures calculated from visible, editable assumptions instead of a fixed table.
- D40 holds the rules, golden numbers, sources and limits; the roadmap has M51–M57.
- Checked with a throwaway test (deleted): the proposed inputs reproduce today's capacity, latency and price for all 10 parts and 3 sizes exactly. The examples today's engine can run agree with it; the rest are by hand only.
- Three rules weren't in the interview and need the user's review: marked (new) in D40.
- Nothing built yet.

## M51: calculated figures (D40b)
- User accepted D40, with its three (new) rules, and asked for M51 (2026-12-23).
- `src/engine/figures.ts`: capacity, latency and price from cores and work per request, or from a provider's limit. It replaces the fixed `REGISTRY` table; the inputs are `ASSUMPTIONS` in `registry.ts`. Analysis, cost, recommendations, the worked sums, the tutor's facts and the draft prompt all use it.
- `params.assumptions` on a node holds only changed values; checked in `schema.ts`; saved, exported and shared with the design.
- Panel: a closed **Assumptions** section with the sum, the inputs and Reset; locked in scenarios and read-only designs. A changed part says "edited" on its card.
- Tutor: told what was changed and the defaults. Draft a design can't set assumptions (tested).
- Added while building, accepted by the user (2026-12-23): outer limits on the inputs, and refusing another part's input (D40b).
- Tests first: 28 engine tests and 11 for the store, share links, wording, tutor and drafts, failing before the code except the share link, draft and what-if ones. 1,039 tests, both typechecks and the build pass. Benchmark 68 ms median (limit 100).
- Unchanged designs: every template, scenario (start and solution) and lesson, at three user counts each, and the AI prompts, compared before and after: byte-identical (throwaway test, deleted).
- In the browser: api1 at 8 ms shows 240%, 41% succeed, db1 25%, $300, as in D40(j); kept after a reload; Reset; locked in Cut the bill.
- Real GLM, once each: a question about the changed assumption (right, shown as written) and the blog draft (passed after 2 calls).
- Not verified: light mode, a screen reader, opening a real share link with changed assumptions in the browser (unit-tested), the live site.

## M52: search index (D40c)
- User asked for the new components first (2026-12-23). M51 was committed (`a7099b2`) and pushed.
- `search` is a `store`, like NoSQL: 200 / 400 / 800 a second, 10 ms, $80 / $160 / $320. In the engine only the tables in `registry.ts` and `schema.ts` changed.
- Editor: palette entry, icon, name colour (#7df3e1, 7.1:1 on the data green), ids `search1`, no outgoing terminal. The leaf check on the card now uses the behaviour, not a list of types.
- Review: a client straight to an index is warned about; searches aren't told to use a cache. Added while building, for the user's review (D40c).
- Tutor: "the search index" names the part in the number check. Draft a design: the prompt says what it is for.
- Lesson **Search**: a rush of searches fails searches but not orders; the index down fails only searches.
- Tests first: 14 new and 2 extended, 15 failing before the code. Existing templates, scenarios and lessons, at three user counts, with their review findings: byte-identical before and after.
- Real GLM: the job board draft used a search index and passed after 2 calls. "Why do some requests fail?" was answered correctly. "...and would a second search1 instance fix it?" fell back to the engine's words, twice: the model worked out 256 and 328 itself instead of calling `what_if`, the number check refused them, and it repeated the same answer until its 4 calls were used. Not specific to this part; not fixed.
- In the browser: the lesson's first three stops, dark and light; adding the part in the editor. Wide lessons touch the pad's edges, as News feed already did.
- Not verified: a screen reader, the live site.

## M53–M56: external service, pub/sub topic, rate limiter, sharding (D40d–g)
- User decision (2026-12-23): build all five new parts, preview them locally, and only then push.
- Engine: three new behaviours (`external`, `topic`, `limiter`) and `shards` on the SQL database. Results now give "throttled" apart from "failed" when a design has a limiter.
- User decision: D40(f)'s formula didn't match its own table, so the formula was corrected and the table kept.
- Editor: palette entries, icons, name colours and panels for the three parts; Shards on the database; "Wants" (percent) on a topic's connections; a three-way bar for succeed, throttled and fail.
- Review: `EXTERNAL_OVER_LIMIT`. Rules added while building are marked in D40(d) and (f) for the user's review.
- Lessons: **Outside services**, **Pub/sub**, **Rate limiter**, **Sharding**.
- Fixed on the way: wide lessons touched the pad's edges, because the canvas library reads a bare 0.25 as a quarter of a pixel; it is now "8%". An old test said writes over the largest database can't be fixed; sharding supersedes it.
- Existing templates, scenarios and lessons: results and review findings byte-identical before and after (69 saved cases, run once all four parts were in the engine).
- Real GLM, tutor: right on sharding; mostly right on pub/sub. For the two lessons with two apps the number check refused its answers, so the student gets the engine's own summary. One refused answer was correct (the limiter's 150 turned away was read as the client's).
- Real GLM, drafts: a blog, a shop with a payment provider and an API with rate limiting passed. For "every order must reach three workers" it used a queue, not a topic, every time, although the prompt was reworded twice; the checks passed it. A 120,000-user logging service failed: once told, it added shards, but ran out of its 4 tries doubling the API servers.
- In the browser, dark and light: the lessons' first stops and two later ones, adding each part, its panel, Shards, "Wants", and Open in the sandbox.
- Not verified: a screen reader, every lesson stop by eye (their figures are tested), the live site.
- 1,114 tests, both typechecks and the build pass. Benchmark 68.6 ms median (limit 100).
- The user previewed all five parts locally and approved them, with the rules added in M53 and M55 (2026-12-23). Next: commit and push, a check on the live site, then M57.
- Committed as `8a76d4b` and pushed. Checked on the live site: stop 2 of all five new lessons gives the right figures, the new parts are in the palette, Open in the sandbox works, no console errors. The live tutor and Draft a design weren't tried on the new parts: they need the user to pass the bot check.

## App lessons: how ten popular apps work (D41)
- User request (2026-12-23): before the next milestone, ten very differently designed popular apps.
- YouTube, WhatsApp, Uber, Google Docs, Dropbox, Amazon, Ticketmaster, Google Search, ChatGPT and Wikipedia, each built around one idea. Instagram and X were left out: Image hosting and News feed already teach theirs.
- Each company's own page was opened first; the walkthrough links to it. What the pages don't say is not claimed (D41b). Sizes, numbers and prices are ours, and the page says so.
- `src/learn/apps.ts` holds them; `src/learn/build.ts` is the document shorthand shared with `index.ts`. Lessons have an optional `source`.
- Learn page: a **Basics** / **Popular apps** switch above the list. Old links work as before. No engine change.
- Tests first: 12 new, failing before the designs existed. All hand-calculated numbers matched the engine on the first run.
- In the browser: the first stop of all ten in dark mode. YouTube's labels were cut off and it was spaced out.
- Not verified: a screen reader, narrow windows, the live site.
- Fixed (from M51): the "edited" mark on a changed part was dark on dark in light mode; it now uses the card's own text colour.
- 1,126 tests, both typechecks and the build pass. Benchmark 69.8 ms median (limit 100).
- The user accepted all ten (2026-12-23).

## M57: the Flash sale challenge and the evals (D40m, D40n)
- A shop goes from 4,000 users to 20,000 for a sale; its payment provider takes 100 calls a second; email, stock and analytics each need every order. Start $610 and 50% succeed; solution $1,090 of $1,100.
- Two new goals: `noRefused` and `delivered`. An outside service's figures are locked in scenarios. All three are for the user's review.
- Tests first; every hand-calculated number matched the engine on the first run. The tutor's own bad advice in the evals (three copies of each order into one queue) showed that `delivered` could be fooled; fixed with a test first.
- Eval sets: tutor 50 to 60 questions, drafts 30 to 35. Results in D40(n): no wrong number shown and no solution given away; drafts have got worse, mostly caches with no database behind them. Not fixed.
- In the browser, dark mode: the start, the locked figures, all hints, the solution with every goal met. No console errors.
- Found, not fixed: `client1` can be edited in every scenario, so fewer requests per user makes any of them easier.
- Not verified: light mode, a screen reader, solving it by hand in the browser, the live site.
- Committed as `8cac171` (app lessons) and `8a4ab50` (M57).

## Draft repairs name the connection (D40o)
- User decision (2026-12-23): fix the repair message and rerun the drafts.
- `src/agents/wiring.ts` tells the model which connection to add or remove, by the parts' names. 7 tests, 6 failing before the code.
- Rerun of all 35: after repairs 25 of the same 30 (83%, was 76%, target 90%) and 4 of the 5 new. Every draft told about a missing connection fixed it at the next try. One run, so the total may be partly chance.
- Left: too few API servers raised one step at a time (3 drafts), an unneeded cache over the budget (2), an oversized database (1).
- 1,191 tests, both typechecks and the build pass.
- Committed as `a01b294`.

### Code grows drafts that are too small (D38r)
- `src/agents/grow.ts`: a draft too small for its traffic gets the sizes the engine recommends, before shrinking. Replicas are never lowered. The preview and the eval report warn when an outside service refuses calls; the draft still passes (the user's choice).
- 35 drafts on GLM: first draft 10 ⇒ 21 (60%), after repairs 29 ⇒ 31 (88%), 77 ⇒ 60 calls. Targets are 70% and 90%, so both are still missed.
- 1,202 tests and both typechecks pass; the build passes; benchmark median 71.9 ms. Preview and warning checked in the browser with a faked AI reply, dark mode only. Not checked: light mode, a screen reader, the live site.
- Found: a highly available draft could pass with single copies of key parts. Fixed next.

### High availability in drafts means one failure loses nothing (D38s)
- `src/agents/survives.ts`, used by check 4 in `checks.ts`: a load balancer may feed only one type of part, and no single failure may lose any requests. Shrinking uses the same check, so it keeps the copies that matter. AI drafts only; the engine and the challenges are unchanged.
- `worker/prompt.ts` tells the model both rules, so the live site needs a deploy.
- 35 drafts on GLM: first draft 21 ⇒ 18 (51%), after repairs 31 ⇒ 31 (88%). Highly available passes that really survive a failure: 8 ⇒ 11 of 14. All 4 failures are over budget.
- 1,210 tests and both typechecks pass; the build passes; shrinking takes at most 121 ms on the reference designs made oversized. Not checked: the preview in the browser after this change, the live site.
- Open: a student who builds the same thing by hand isn't warned.

### Drafts that fit the budget (D38t)
- `src/agents/budget.ts`: over budget, code takes out the parts the checks don't need (`trim`), and the feedback lists other changes that would fit (`fitting`). The student sees what was taken out under "Sized by the engine".
- 35 drafts on GLM: first draft 18 ⇒ 20 (57%), after repairs 31 ⇒ 33 (94%, target 90%). One run, so not proven.
- 1,220 tests and both typechecks pass; the build passes. Preview and Use this design checked in the browser with a faked AI reply, in light mode. Not checked: a screen reader, the live site.
- Open: the first draft is below its 70% target, mostly a cache with nothing behind it and missing second copies. An app that never reads its database still passes "works".
- About 9,600 of the day's 10,000 free neurons are used on 2026-12-23.

### First drafts: caches connected, second copies added (D38u)
- `connect` in `src/agents/wiring.ts`: a cache or CDN with nothing behind it gets the part its callers already use, a database first. `copies` in `src/agents/survives.ts`: when high availability is asked, a part whose loss loses requests gets a second copy, and a database a replica with failover.
- Saved first drafts of 2026-12-23 through the finished code: 99 ⇒ 128 of 175 pass (73%, target 70%). None of the 35 reference designs changes.
- 1,230 tests and both typechecks pass; the build passes. Checked in the browser with a faked AI reply that made both mistakes, dark mode.
- **Not done yet:** the 35 drafts with the real model (waiting for the free quota, after midnight UTC). Not checked: a screen reader, the live site.

### Wrong connections fixed, and data must be read (D38v)
- `src/agents/rewire.ts`: a connection out of a data store goes, and with high availability a load balancer feeds only its API servers; the API servers call what was behind it. `unread` in `wiring.ts`, used by check 2: a design whose data stores get no reads fails.
- `worker/prompt.ts` says so too, so the live site needs a deploy.
- Found: 12 of the 128 saved first drafts that passed before never read any data store.
- Saved first drafts of 2026-12-23 through the finished code: 136 of 175 pass (77%, target 70%); of the 128 before, only 116 read their data. None of the 35 reference designs changes. No model call was made.
- Two older test designs never read their data and were given a reader, with new hand-calculated figures (D38v).
- 1,248 tests and both typechecks pass; the build passes; benchmark median 70.0 ms. Checked in the browser with a faked AI reply, dark mode: an unread database is sent back, both wrong connections are fixed, $420 as calculated.
- **Not done yet:** the 35 drafts with the real model, for (u) from `cb5112b` and for (v), after midnight UTC. Not checked: light mode, a screen reader, the live site.

### Both draft runs done, targets met (D38w)
- 35 drafts on GLM, 2026-12-24. With (u) alone (`cb5112b`): first draft 26 (74%), after repairs 33 (94%). With (u) and (v): first draft **28 (80%)**, after repairs **32 (91%)**. Targets are 70% and 90%. One run each.
- 2,252 neurons for both. The 3 that still fail on the current code are over budget; reasons in D38(w). Not fixed.
- No code changed. 1,248 tests and both typechecks pass (run before the docs were edited).
- Not checked: the live site. (v) changed the Worker's prompt, so it needs a deploy.

## Accounts, cloud saves and progress planned: D42 written (Proposed)
- User request (2026-12-24): sign-in, cloud saves, progress tracking, and drafting.
- D42: optional GitHub sign-in, Cloudflare D1, a Save button, progress that merges at sign-in. The roadmap has M58-M60.
- It reverses the "no accounts" rule of Phases 8-13, so it waits for the user's review. Nothing is built.

## M58: progress in the browser (D42f)
- User accepted D42 and its three suggestions (2026-12-24): GitHub alone, a Save button, a lesson finished at its last stop.
- `src/store/lessonProgress.ts`: finished lessons under `sds:lessons`, read leniently, only ever added to. It reads again before writing, so two tabs don't undo each other.
- Learn list: a tick on each finished lesson and "1 of 14 finished", counted for Basics and Popular apps apart. The Open menu's heading says "Scenarios (2 of 6 finished)"; its ticks were there already.
- If the browser refuses storage, the tick still shows until the page is closed, and the page says it isn't saved.
- Tests first: 6 new, failing before the code. 1,254 tests, both typechecks and the build pass. No engine change.
- In the browser (built page): no tick at stop 3, a tick at stop 4 of 4, kept after a reload, refused storage, both groups, the Open menu, dark and light. No console errors.
- Not verified: a screen reader, the live site, two real tabs side by side (unit-tested).
- Next: M59, sign-in. It needs the user's two GitHub apps and the D1 database first.

## M59 setup: addresses settled
- The user confirmed the live site is https://sandbox.sysdesign.workers.dev (2026-12-24); it answers 200. D42(c) now names both GitHub return addresses, live and local.
- Setup steps given to the user: two GitHub OAuth apps, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.dev.vars` and in the Worker's secrets, and a D1 database named `sandbox`. No sign-in code yet.

## M59: GitHub sign-in (D42c, d, g)
- The user created the D1 database `sandbox` and the GitHub keys. `wrangler.jsonc` has the binding `DB`; the tables are in `worker/migrations/`. M59 makes `users` and `sessions`; `designs` and `progress` come with M60.
- `worker/account.ts`: `GET /api/auth/start`, `GET /api/auth/callback`, `GET /api/account`, `POST /api/auth/signout`, `DELETE /api/account`. The state and PKCE verifier wait in a 10-minute cookie, so starting a sign-in writes nothing to the database.
- The return address is picked from two fixed sites (live and localhost:8787); on any other address accounts are off.
- Signed out, `GET /api/account` answers `{ user: null }`, so an ordinary visit logs no error. `SIGNED_OUT` is for actions that need an account.
- Deleting a user deletes everything of theirs through `ON DELETE CASCADE`; M60's tables must have it too.
- `src/components/Account.tsx`: "Sign in" in the top bar, or the name with Sign out and Delete my account. Hidden without the Worker, the keys or the database.
- Tests first: 17 new, run against real SQLite with the real migration file. 1,271 tests, both typechecks and the build pass. No engine change.
- In the browser (local Worker, made-up user, since deleted): failed and cancelled messages, the menu, Escape, delete declined and accepted, dark and light. GitHub's login page opens from the redirect.
- Not verified: a complete sign-in with a real GitHub account, sign-out by its button (its route is tested), a screen reader, the live site.
- Before the live deploy: `npx wrangler d1 migrations apply sandbox --remote`. Without the tables the button shows but sign-in fails.

## M60: cloud saves and synced progress (D42d-h)
- M59 is pushed and live; the user's own GitHub sign-in worked on the local Worker.
- `worker/migrations/0002_designs_progress.sql`: `designs`, `progress`, and the day's save count on `users`.
- `worker/saves.ts`: `GET/POST /api/designs`, `GET/PUT/DELETE /api/designs/:id`, `POST /api/progress`. Each limit is part of one SQL statement, so requests sent together can't pass it.
- `src/store/account.ts` (who is signed in, merging progress, signing out), `src/store/cloud.ts` (which cloud design the pad came from), `src/components/CloudDesigns.tsx` (Save, My designs, the newer-copy question).
- Lessons sync from the Learn page and the sandbox; scenarios from the sandbox.
- Signing out clears finished progress from the browser once the account has it. The design on the pad stays, as D42(f) names only progress.
- Tests first: 30 new (14 Worker, 15 account and cloud, 1 lessons). 1,301 tests, both typechecks and the build pass. No engine change.
- In the browser (local Worker, made-up user, since deleted): merge at sign-in, save, save again, conflict and replace, reload, New, open, declined open, delete, a lesson finished on Learn, sign-out. Below about 1,200px the bar takes one more row when signed in.
- Not verified: two real computers (the second was simulated), a screen reader, the live site.
- Before pushing: `npx wrangler d1 migrations apply sandbox --remote`.

## M60 live (2026-12-24)
- Pushed as `5e56bda`; the live database has all four tables. Signed out, every design and progress route answers `SIGNED_OUT`, and a change from another site is refused.
- The user signed in with GitHub on the live site, saved a design, saw it under My designs and opened it again with its parts.
- Not verified live: progress following the account (no lesson finished while signed in yet), the newer-copy question between two real computers, a screen reader.

## Rights check: tour character and sounds (2026-12-24)
- Character: Agnes Tachyon from *Uma Musume Pretty Derby* (Cygames), cut from a picture that carried someone else's watermark. No permission found. The official fan-work guideline doesn't mention reusing pictures, or websites and apps; the game's terms keep all image rights with Cygames or others. The arms, legs and faces in `Guide.tsx` are redrawn as her too.
- `stone.mp3`: from "Moving Stone Meme Sound Effect #sfx", tagged "Crazy SFX". No source page or licence found.
- `click.mp3` and `whoosh.mp3`: the file names follow Pixabay's pattern (Universfield 351398, ribhavagrawal 230554). Pixabay's licence allows use and changes without credit, but not passing the files on unchanged. Their own pages weren't found, so the source rests on the names.
- The live site and the public GitHub repo both serve the character and the stone sound; git history keeps them after a replacement.
- User decision (2026-12-24), after seeing this: keep both as they are.

## Groq switched off on the live site (2026-12-24)
- User decision after a summary of Groq's terms (D39m). Checked: `GROQ_API_KEY` is gone from the live Worker's secrets, and the site answers.
- When Cloudflare's daily allowance is used, the AI says so until 00:00 UTC, as before M50.
- Left before switching on: 8 tutor questions, 30 drafts, and the under-18 question.

## Groq evals finished for the tutor, drafts cut short (2026-12-24, D39n)
- Tutor: 18 questions, no wrong number shown and no solution given away. Right point 9 of 18, shown 11 of 16.
- Drafts: 18 of 35 passed; 17 got no answer because gpt-oss reasons past the 800-token answer limit. Two were replayed at 2,000 tokens and came back complete.
- No code changed. Groq stays off on the live site. The local eval Worker is stopped.

## Longer answers for Groq's drafts (2026-12-24, D39o)
- Groq's drafts may use 2,000 tokens an answer; the tutor and Cloudflare stay at 800. Two tests added: 1,303 pass, both typechecks clean.
- Rerun of the 17 unanswered drafts: 13 passed, 1 went over its budget, 3 are left because the day's allowance ran out. Both runs together: 31 of 32 pass.
- Not deployed. Groq stays off on the live site.

## One menu in the top bar (2026-12-25, D43)
- Every button in the bar moved into a Menu at its left (`BarMenu.tsx`). No action changed.
- 1,303 tests, typecheck and build pass. Checked in the browser on the local Worker with a made-up user (since deleted): every item except Delete my account and picking a scenario, Escape, pressing the pad, focus, the newer-copy question, light and dark, a short window, and the tour page. Not checked: a screen reader.
- Not deployed.
