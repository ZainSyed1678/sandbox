# System Design Sandbox

A learning tool: students design architectures on a canvas and get instant capacity, latency, failure and cost analysis.

## Source of truth
- `docs/DECISIONS.md`: engine maths and edge cases (D1–D11). **Follow it exactly. If code and a decision disagree, stop and ask.**
- `docs/ARCHITECTURE.md`: map of the engine pipeline and invariants.
- `docs/ROADMAP.md`: milestones and acceptance criteria. Work only on the current milestone.
- `documentation.md`: progress log. **Update it after every step.**
- `SPEC.md`: original product vision; superseded wherever DECISIONS.md is more specific.

## Commands
- `npm test`: Vitest (run once)
- `npm run test:watch`: Vitest watch mode
- `npm run typecheck`: `tsc --noEmit`
- `npm run bench`: performance check (200 nodes / 400 edges ≤ 100 ms median), kept out of `npm test`

## Layout
- `src/engine/`: pure TypeScript analysis engine. **No React, DOM, I/O or randomness.** Tests sit next to the code (`*.test.ts`).
- `src/tutor/`: the AI tutor (D35): facts for the model, `what_if`, the number check and the LangGraph agent; `questions.ts` is Question my design (D36). It only reads the engine. The panel is `src/components/Tutor.tsx`; placeholders are marked `PLACEHOLDER` in the code.
- `worker/`: the Cloudflare Worker for the AI routes (D34), with its own `tsconfig.json`. Rules in `handler.ts`; `index.ts` only connects Cloudflare's services. Run it locally with `npx wrangler dev --local` after `npm run build` (the model call fails there; everything else works).
- Frontend (Next.js + React Flow) arrives in Phase 2. Nothing in the engine may depend on it.

## How we work
- **Claude writes the engine logic; the user reviews it.** For each step: explain the concept, write tests first, implement, show green output, then walk through the code so the user can review and question it. Keep steps small enough to review in one sitting.
- One milestone at a time: tests green → typecheck clean → review → one commit → next.
- Golden tests use hand-calculated numbers from DECISIONS.md; never "fix" a test to match the code.
- Simplest code that satisfies the decisions. No abstractions for future components, no speculative config (Ponytail / Karpathy).
- Claims of "done" need observed command output (Gravitas). Say what wasn't verified.

## Engine rules (quick reference)
- Reads and writes are tracked separately everywhere.
- Never round inside the engine; round only for display.
- No `NaN`/`Infinity` in outputs: use `null` plus a status.
- Never throw on user input; return `invalid` with all detectable errors.
- Deterministic: tie-break by ascending node id, never by insertion order.

## Commits
Conventional style (`feat(engine): …`, `test(engine): …`, `docs: …`).
