# CLAUDE.md – GTM Intelligence Studio
Customer-discovery platform (not a cold-email blaster). Spec: `docs/SPEC.md` · Roadmap: `docs/ROADMAP.md` · ADRs: `docs/adr/` · Changelog: `CHANGELOG.md`.
**Next.js 16 has breaking changes – read `node_modules/next/dist/docs/` before using unfamiliar APIs.**

## Status
Phase 1 complete (foundation + Master Instructions Studio). Next: Phase 2 (companies/prospects + Neon wiring). Modules other than Overview, Master Instructions, Settings are honest placeholders.

## Rules
- Never fabricate facts; label verified / user-provided / hypothesis / unknown. Never present inferences as facts.
- No send code. `DRY_RUN` stays true. Human approval before any external communication.
- Keep secrets server-side; never commit `.env*` (only `.env.example`). Never delete user data (`.data/`).
- Don't invent product positioning or business rules; instruction fields stay empty by default.
- System rules (`src/lib/instructions/system-rules.ts`) are non-overridable.
- Pure logic in `src/lib` (tested); I/O in `src/server`; Zod-validate every server action input.
- Add tests with features; run `npm run check` (lint, typecheck, vitest, build) before finishing a phase. Don't claim untested things work.
- Document significant decisions as ADRs *before* implementing architectural changes; update CHANGELOG.
- Metrics must show sample size; label synthetic data.

## Commands
`npm run dev` (port 3000; this workspace's launch config uses 3217) · `npm test` · `npm run lint` · `npm run typecheck` · `npm run build` · `npm run db:generate` · `npm run test:e2e` (needs `npx playwright install chromium`).
