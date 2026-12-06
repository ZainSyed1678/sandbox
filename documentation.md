# Progress Log

What has been built, what it means, and what's next. Newest at the bottom.
Formulas live in [docs/DECISIONS.md](docs/DECISIONS.md); milestones in [docs/ROADMAP.md](docs/ROADMAP.md).

## Status

| Milestone | Status |
|---|---|
| M0: Repo, docs, tooling | ✅ Done (commit `f3507e4`) |
| M1: Walking skeleton (Client → API → SQL DB) | ✅ Done |
| M2: Validation and contract | ✅ Done |
| M3: Fan-out and load balancer | ⬜ Next |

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
