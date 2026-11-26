# 0001 – Project structure & stack
**Status:** accepted · 2026-11-26
- App lives in `gtm-intelligence-studio/` (the parent folder holds unrelated projects).
- `src/lib/**` is pure, isomorphic domain logic (no I/O) – unit-tested. `src/server/**` is server-only I/O. `src/app/**` is routing + server actions. `src/components/**` UI. `src/db/**` schema/migrations.
- UI primitives are hand-written shadcn-style components over Radix (the shadcn CLI was skipped to avoid network/tooling coupling with Tailwind 4 / Next 16); they can be swapped for generated ones without API changes.
- Design tokens are CSS variables in `globals.css`; dark mode via `next-themes` class strategy.
- Mutations use Server Actions; all inputs are Zod-validated server-side.
