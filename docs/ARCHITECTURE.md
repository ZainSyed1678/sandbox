# Architecture

Formulas and edge cases live in [DECISIONS.md](DECISIONS.md) (D1–D22). This page is the map; the decisions log is the law.

## Shape

```
SavedDocument ──► model ──► analyze(model) ──► Result ──► UI
                 (layout is persisted alongside but never read by the engine)
```

- **Engine** (`src/engine/`): pure TypeScript. No React, DOM or I/O. Deterministic. Never throws on user input (D11).
- **Registry** (`src/engine/registry.ts`): static data, one entry per component, each mapped to one of 11 behaviours (D8, D40). `BEHAVIOUR` + `is(node, behaviour)` (D22a): engine rules test the behaviour, never the type name, so a new component with an existing behaviour (CDN, API Gateway, Object Storage) is a schema entry, a `BEHAVIOUR` line and registry numbers.
- **Figures** (`src/engine/figures.ts`, D40b): the one place a part's capacity, latency and price come from, calculated from `ASSUMPTIONS` (in the registry) and the node's own `params.assumptions`. Everything that needs one of them calls `figuresOf(node)`.
- **UI** (Next.js + React Flow, M12+): `src/store/design.ts` holds the design (nodes, edges, positions, settings) and builds the engine model with `toModel()`; `src/store/document.ts` builds and parses the saved document (D23; autosave, import, export). `useAnalysis()` runs `analyze()` once per design change and shares the result; `src/components/describe.ts` turns the Result into display text (all rounding happens there, never in the engine); `src/components/` renders the palette, pad, top bar and the combined edit/results panel. It holds no analytical logic and the engine never imports it.

## Behaviours (D8)

| Behaviour | Routing rule | Decision |
|---|---|---|
| `source` | generates demand from `totalUsers × share` | D3 |
| `resolver` (`dns`) | transparent: unlimited capacity, W 0, free hop in; several targets split like an LB | D7, D17 |
| `loadBalancer` | per-class split over healthy carriers (health checks: killed targets removed) | D1, D5, D9, D18 |
| `compute` | independent fan-out, `out = accepted × ratio` | D1 |
| `cache` | reads × (1 − hit) forwarded; writes forwarded; both consume capacity | D1, D5 |
| `queue` | sync publish in; async consume out, split between live competing consumers | D2, D4, D15, D18 |
| `sqlStore` | leaf with primary + replica pools; reads and writes fail and wait per pool | D5, D16 |
| `store` (`nosql`, `search`, `objectStorage`) | leaf, evenly sharded: capacity = instances × per instance | D5, D17 |
| `external` | leaf with a fixed limit and a fixed latency; no size, no recommendation | D40d |
| `topic` | sync publish in; async copies out, `accepted × ratio` to each subscriber, never split | D40e |
| `limiter` | passes on up to its limit, like a gateway; fixed latency; its drops are "throttled", not "failed" | D40f |

SQL `shards` multiply both pools and the cost (D40g); they are not a behaviour.

## Pipeline inside `analyze`

1. **Validate** (D11): schema → fields/references → structure (cycles via Kahn + DFS, LB routing). Any error ⇒ `invalid`, stop.
2. **Order** (D6, D10): Kahn's algorithm with ready nodes taken by ascending id.
3. **Demand** (D3): client demand per class.
4. **Forward pass, constrained** (D1, D2, D5, D9): topological order; each node accepts `min(offered, capacity)` and pushes `accepted × effRatio` per class.
5. **Forward pass, unconstrained** (D10): same, capacity = ∞ ⇒ potential demand.
6. **Backward pass** (D2, D4): reverse order; success `s^k` and latency `L^k` per node per class.
   With a limiter, a second success pass in which only live limiters drop gives the throttled share (D40f).
7. **Aggregate** (D2, D4): per client and demand-weighted overall.
8. **Derive** (D10): bottlenecks, scaling recommendations, SPOFs (re-run steps 4–7 per candidate with SPOF detection off).
9. **Assemble** the Result: finite, JSON-serialisable, `null` + status for unavailable values (D11).

Every rule applies to reads and writes separately unless a decision says otherwise.

## Invariants (test these)

- Same input ⇒ deep-equal output, regardless of node/edge insertion order.
- Input is never mutated.
- No `NaN` / `Infinity` anywhere in the output.
- Layout never affects results.
- Accepted traffic ≤ capacity at every node and pool.
- Traffic is conserved: what an edge carries out equals what its target receives on that edge.

## Open decisions (resolve when they become relevant)

- Real price table and sources (D20 prices are provisional); usage-based pricing (deferred by D20c).
- Runtime validation library (Zod proposed).
- Default capacity / latency numbers per component and size.
- Rule-based review, LLM review, templates, UI details.

## Failure injection (D9, D18)
- `killed` (any non-client node) and `primaryKilled` (SQL) sit beside `params`; killed ⇒ capacity 0, so D2's down rules do the rest.
- Health checks happen inside `effectiveRatios`: LBs and queues renormalise over live targets; DNS does not.
- Failover (D31, opt-in): `entriesFor` turns a killed primary with `failover` into a live primary with R − 1 replicas; `fallingBack` gives a killed cache with `fallback` hit rate 0 and makes `forwardPass` pass its offered traffic on.

## Advice layer (D10, D19)
- **Unconstrained pass** (`potential.ts`): the same forward pass with unlimited capacities (kills stay) ⇒ `potential` demand and load per node and SQL pool.
- **Bottlenecks** (`bottlenecks.ts`): highest current and potential load; `HIDDEN_BOTTLENECK` when they differ.
- **SPOFs** (`spofs.ts`): kill each candidate, re-run `flow` (effective ratios, forward pass, success pass only; no recursion) with that one node's capacity or SQL entry changed, list clients and classes that drop to 0.
- **Recommendations** (`recommend.ts`): size each node from potential demand at τ (`settings.targetUtilization`, default 0.7), with `monthlyCostDeltaUsd` (D20e). SQL: cheapest size + replicas that meets τ, only when over target (D21).

## Cost (D20)
- `cost.ts`: `nodeCost` = instances × price (SQL: (1 + R) × price; DNS flat; client 0). Depends only on the design, never on traffic or kill switches. `cost.monthlyUsd` sums every node.
- **Performance:** `prepare` builds what a kill can't change once per analysis (capacity and SQL tables, demand, topological order, roles, outgoing edges); SPOF re-runs copy the capacity and SQL tables with one entry changed and share the rest. Edges are visited in their original order, so results are identical to a full re-run. `npm run bench` guards the 100 ms target.

