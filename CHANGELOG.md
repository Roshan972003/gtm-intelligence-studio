# Changelog

## 0.1.0 – Phase 1 (2026-11-26)
### Added
- Next.js 16 / TypeScript strict / Tailwind 4 app with light + dark design system, collapsible sidebar, mobile drawer, ⌘K command palette (navigation).
- Overview dashboard with real setup progress (no synthetic data).
- Master Instructions Studio: structured fields, unlimited custom blocks (CRUD, duplicate, reorder, enable/disable, priority, scope, category, mandatory/preferred), autosave draft, publish, version history, restore, plain-text + JSON import, JSON/Markdown export, search, conflict detection, effective-instruction preview, mock-provider playground.
- Non-overridable system safety rules; user blocks that violate them are excluded and reported.
- Drizzle Postgres schema (all planned entities) + generated migration `0000_init`.
- AI provider interface, deterministic mock provider, validated/retrying/cached/logged runner.
- Vitest unit + integration tests; Playwright smoke spec.
### Changed
- Disabled `cacheComponents`/`partialPrefetching` from the scaffold (ADR-0002).
