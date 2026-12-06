# System Design Sandbox — Spec

> **Status:** original product vision. The engine model, component scope and phases have been refined in [docs/DECISIONS.md](docs/DECISIONS.md) (D1–D11), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/ROADMAP.md](docs/ROADMAP.md). Where they differ, those documents win.

## 1. What it is

A web app where students design system architectures on a canvas (n8n-style), set a workload, and instantly see what happens: resource usage, bottlenecks, latency, cost, failure points, and a review of the design's pros and cons.

**Audience:** college students learning system design so they can scale their own projects.

**Product surfaces (eventual):**
1. **Sandbox**: free-form canvas design + analysis (core; phases 1–2).
2. **Guided scenarios**: step-by-step builds and challenges (phase 4).
3. **Learn classic architectures**: annotated reference designs (phase 5).

## 2. Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Canvas, ~14 core components, analytical engine, live results, load slider, localStorage + JSON import/export | **Now** |
| 2 | Rule-based review, cost estimates, 4 templates, "kill node" failure injection, LLM review, URL share link | **Now** |
| 3 | LLM advisor (describe app → recommendation) + generator (LLM outputs a graph onto canvas) | Later |
| 4 | Guided scenarios | Later |
| 5 | Learn classic architectures page | Later |
| — | Auth (Google/GitHub via Supabase), cloud saves, progress tracking | After core works |
| v2 | Time-based simulation, multi-region/network latency, real queueing models | Later |

## 3. Tech stack

- **Next.js + TypeScript** (App Router), hosted on **Vercel**
- **React Flow (`@xyflow/react`)** for the canvas
- **Zustand** for state
- **Tailwind CSS** for styling
- **Engine:** a pure TypeScript module with no React/DOM imports (`src/engine/`), so it can be tested on its own and run server-side later
- **Vitest** for tests
- **LLM:** Anthropic API from a Next.js server route; Claude Sonnet 5.5 (`claude-sonnet-5-5`) for reviews/generation, Claude Haiku 5.5 (`claude-haiku-5-5`) for quick hints. Model IDs live in a single config value
- **Rate limiting:** Upstash Redis (or Vercel's built-in limiting)
- **Later:** Supabase (auth + Postgres)

## 4. Core model

### 4.1 Demand vs. supply
- **Demand** is defined **only on Client nodes**: DAU, peak concurrent users, requests/user/min, read/write ratio, average payload size.
- **Supply** is every other node: instance count, instance size (S/M/L), plus type-specific parameters (cache hit rate, DB read replicas, etc.).
- A global **user-count slider** (100 → 10M, logarithmic) scales the client demand. Moving it recomputes everything live.

### 4.2 Component registry (data-driven)
Every component is a **data definition**, not custom code. Adding a component means adding one registry entry, with no engine changes.

```ts
interface ComponentDef {
  type: string;                 // "redis-cache"
  label: string;
  category: "client" | "edge" | "compute" | "storage" | "async" | "other";
  icon: string;
  behavior: "source" | "proxy" | "compute" | "splitter" | "queue" | "storage";
  params: ParamDef[];           // editable fields + defaults + tooltip with source of number
  capacityPerInstance: Record<"S" | "M" | "L", number>;  // RPS (or ops/s)
  baseLatencyMs: number;
  monthlyCostUsd: Record<"S" | "M" | "L", number>;
  accepts: ConnectionRule[];    // which upstream types may connect + protocol label
  rules: string[];              // review rule IDs relevant to this component
}
```

**Engine behaviour types:**
- `source`: generates traffic (Client)
- `proxy`: passes traffic through and adds latency (DNS, CDN, LB, API Gateway, Rate Limiter)
- `compute`: processes requests (API Service, Worker, Search)
- `splitter`: sends hit% back and miss% downstream (Cache, CDN)
- `queue`: decouples; async edges out of it absorb bursts (Message Queue)
- `storage`: terminal; reads can be spread over replicas (SQL, NoSQL, Object Storage)

Some components combine behaviours, e.g. the CDN is a proxy + splitter. The registry config expresses this.

### 4.3 Phase-1 component set
| Behaviour | Components |
|---|---|
| Source | Client (web/mobile) |
| Proxy | DNS, CDN, Load Balancer, API Gateway, Rate Limiter |
| Compute | API Service, Worker, Search (Elasticsearch) |
| Splitter | Cache (Redis) |
| Async | Message Queue |
| Storage | SQL DB (primary + read replicas), NoSQL DB, Object Storage |

Defaults are realistic order-of-magnitude values. Every number has a tooltip saying where it comes from.

### 4.4 Connections
- The **edge type/protocol is inferred** from the endpoint types and labelled like a real system: DNS lookup, HTTP, DB connection, publish, consume, replication.
- Two engine-level edge kinds: **sync** (adds latency, failure spreads upstream) and **async** (through a queue: decoupled).
- **Unrealistic connections are allowed but flagged** with an explanation (e.g. Client → DB: "clients should never talk to the DB directly, because…").
- Traffic splitting is a **node** property (cache hit %, LB even split), not an edge property.
- **Cycles** are allowed: traffic is propagated repeatedly until it settles (max ~20 passes) and the cycle is flagged as a "feedback loop".

## 5. Analysis engine (steady-state, analytical)

Input: graph + registry + workload. Output: per-node and system-wide results. Pure function, run on every change.

**Per node:**
- `incomingRps`: propagated from sources through edges and splits; reads/writes tracked separately
- `utilization ρ = incomingRps / (instances × capacityPerInstance[size])`
- `latency = baseLatency / (1 − ρ)`, capped as ρ → 1
- `ρ > 1` → overloaded: extra requests are dropped, and failure spreads upstream over sync edges
- `instancesNeeded = ceil(incomingRps / (capacityPerInstance × 0.7))`

**System-wide:**
- Bottleneck (the node with the highest ρ)
- End-to-end p50/p95 latency along request paths (plus a fixed per-hop network latency; single region)
- Total monthly cost (rough estimate, clearly labelled)
- Single points of failure: any node on a critical path with 1 instance and no redundancy
- Dropped/failed request %

**Failure injection (phase 2):** mark a node as killed, then recompute. Traffic reroutes if there's redundancy; otherwise failure spreads upstream.

Each node's detail view shows the formula and inputs used, so students learn the reasoning.

## 6. Review (phase 2)

1. **Rule engine (deterministic, free):** graph checks that produce findings with a severity and an explanation. Examples:
   - Single DB with no replica → SPOF
   - Read-heavy (≥80% reads) with no cache → suggest a cache
   - Worker with no queue in front → suggest a queue
   - Client connected directly to a DB → security/architecture warning
   - Single instance behind no LB → SPOF
2. **LLM review:** receives the graph, the engine results and the rule findings, and explains the pros, cons and trade-offs in plain language. It must not contradict the rule findings.

**LLM abuse protection (guest mode):** per-IP rate limit (~10 reviews/day), a global daily spend cap, and response caching by graph hash.

## 7. UI

- **Canvas:** palette of components (by category) → drag onto canvas → connect handles.
- **Node coloring:** green < 70% utilization, amber 70–100%, red > 100% or failed. Edges are labelled with RPS and show animated flow dots.
- **Results panel:** bottleneck, p50/p95 latency, monthly cost, SPOF list, dropped %, review findings.
- **Node click:** detail view with parameters, numbers and formula.
- **Top bar:** user-count slider, templates menu, import/export JSON, share link (phase 2).
- **Desktop-first.** Mobile shows a read-only view plus a "best on desktop" notice.
- The canvas must support a **read-only + annotations** mode (needed by phases 4–5).

## 8. Persistence (guest mode)
- Auto-save to localStorage.
- Export/import a design as JSON (versioned schema: `{ version, nodes, edges, workload }`).
- Phase 2: share link that encodes a compressed graph in the URL.

## 9. Templates (phase 2)
1. **Monolith:** Client → API → SQL DB
2. **Classic 3-tier:** DNS → LB → 3× API → DB primary + replica
3. **Read-heavy:** 3-tier + Redis cache + CDN in front of object storage
4. **Async processing:** API → Queue → Workers → DB

## 10. Testing
- Vitest unit tests for the engine against **golden graphs** whose results are worked out by hand, starting with the 4 templates (e.g. "3-tier at 50k users → DB is the bottleneck").
- Tests for registry validation (every entry has complete defaults, costs and connection rules).

## 11. Proposed structure
```
src/
  engine/        # pure TS: propagate, analyze, rules, types
  registry/      # component definitions (data)
  templates/     # template graphs (JSON)
  app/           # Next.js routes; app/api/review/route.ts for the LLM
  components/    # canvas, nodes, panels, slider
  store/         # Zustand
tests/
```

## 12. Deferred decisions
- Guided scenario format and grading (phase 4)
- Learn page content format (phase 5)
- LLM advisor/generator prompt and output schema (phase 3)
- Auth/accounts details
- Multi-region modeling, time-based simulation (v2)
