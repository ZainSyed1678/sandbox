# System Design Sandbox

**Learn system design by breaking it.** Draw an architecture on a canvas, push up to 10 million users through it, and see right away what breaks, why it breaks, and what the fix costs.

[![Watch the 21-second demo](docs/media/demo-poster.jpg)](docs/media/demo.mp4)

▶ **[Watch the demo video (21 s)](docs/media/demo.mp4)**

---

## What you can do

### Design on a canvas
- Drag components onto an engineering-pad canvas and wire them together: **client, DNS, load balancer, CDN, API gateway, API server, worker, queue, cache, SQL database (with read replicas), NoSQL store and object storage**.
- Set each part's instances, size, cache hit rate, replicas, retries, fallback and failover.
- Add notes to explain your thinking right on the canvas.

### Push real load through it
- Drag the **Users** slider from 100 to 10,000,000 and watch every component react instantly.
- Each card shows its load bar; anything over 100% turns red and shows how many requests it drops.
- The top bar always shows the three numbers that matter: **share of requests that succeed, average latency and monthly cost**.

### See what breaks, and why
- The Results panel names the **bottleneck**, the **single points of failure** and the share of requests that fail, in plain words.
- **Every number shows its working.** Under each card you can read the formula behind it, for example `replicas 1,200 ÷ (1 × 1,000) = 120%`, so you learn the reasoning as well as the result.
- Reads and writes are tracked separately, so you can see a cache take reads off the database while writes still go to the primary.

### Fix it and see the trade-off
- **Fix it** suggestions show exactly what to change ("api1–api3: 2 instances each"), the load before and after, and the change in monthly cost.
- Try a fix and compare: in the demo, adding a cache takes a 3-tier design from **86% to 100%** of requests succeeding, for **+$220 a month**.

### Test failures
- Kill any component, or only a database's primary, and see what still works.
- **If it fails** shows, for every critical part, whether reads and writes carry on or stop.

### Learn with built-in content
- **Templates:** Monolith, Classic 3-tier, Read-heavy and Async processing, each with the lesson it teaches.
- **Lessons** (`/learn`): annotated walkthroughs of classic architectures, from "one server does everything" to "when the cache fails".
- **Scenarios:** guided builds and challenges such as *First steps*, *Scale the monolith*, *Too many readers*, *Cut the bill* and *The backlog that never drains*, checked automatically when you finish.
- **How it works** (`/tour`): a guided tour that builds a design in the real editor, step by step, from adding parts to designing Instagram and testing a failure.

### Ask the AI tutor
- Ask questions about your own design and get answers grounded in it.
- The tutor tries fixes with a **what-if** tool on the real engine before suggesting them.
- **Question my design** turns the tutor around: it asks you about your design so you have to explain it.
- Every number in an answer is checked against the engine before you see it.

### Save and share
- Your work saves automatically in the browser.
- **Export** and **Import** designs as JSON files.
- **Share** copies a link that opens your design read-only, so anyone can explore it and test failures without changing it.
- Light and dark themes, built with keyboard and screen-reader use in mind.

---

## Why the numbers are trustworthy

The analysis comes from a **deterministic engine**: no randomness and no simulation noise, so the same design always gives the same answer. Its formulas for capacity, queueing latency, failure propagation and cost are written down in [`docs/DECISIONS.md`](docs/DECISIONS.md) and checked against hand-calculated examples by more than 950 tests. It analyzes a 200-component design in about 70 ms, which is why everything updates as you drag.

---

## Run it locally

```bash
npm install
npm run dev        # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | Run the test suite |
| `npm run typecheck` | Type-check the app and the Worker |
| `npm run bench` | Performance check (200 nodes / 400 edges) |

The AI tutor runs on a Cloudflare Worker in [`worker/`](worker/). To try it locally: `npm run build`, then `npx wrangler dev --local`.

## Built with

TypeScript · Next.js · React · React Flow · Zustand · Tailwind CSS · LangGraph · Cloudflare Workers · Vitest
