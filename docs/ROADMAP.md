# Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | App foundation, design system, shell, Overview, Master Instructions Studio, DB schema/migration, AI provider + mock, tests | **Done** (verification checkpoint) |
| 2 | Companies & prospects: Quick Add, Smart Paste, CRUD, CSV import, duplicates + merge, campaigns, suppression, provenance, custom fields, instruction hierarchy, Postgres (PGlite/Neon) persistence, workspace scoping | **Done** (verification checkpoint) |
| 3 | Research & evidence engine: Gemini provider, hardened fetcher, planner, extraction + verification, jobs, hypotheses & personalisation intelligence, Research Studio, Smart Paste AI | **Done** (verification checkpoint; live Gemini validation not executed) |
| 4 | ✅ Outreach Studio: evidence-gated email/LinkedIn drafts, critic, approvals, bulk drafts, manual logging (CHANGELOG 0.4.0) |
| 5 | Quality critic (deterministic checks first), approvals, experiments | Planned |
| 6 | Email integration (Resend/Gmail, approval-gated), conversation capture, reply classification | Planned |
| 7 | Customer discovery intelligence (evidence-linked findings, hypotheses) | Planned |
| 8 | GTM analytics + AI Intelligence Chat | Planned |
| 9 | Hardening: auth, rate limiting, retention/export/delete, e2e, deployment | Planned |

## Backlog / ideas (not scheduled)
- Drag-and-drop block reordering (currently accessible up/down buttons).
- Instruction diff view (line-level) in version history.
- Optional LLM-assisted conflict detection (kept advisory; deterministic checks stay authoritative).
- Real auth (Phase 2/9) – Phase 1 is a single local user with no login.

## Deferred from Phase 2 (known gaps)
- Neon driver integration tests (need credentials); real authentication/authorisation and roles (interim Basic-auth gate only) → Phase 9.
- Drag-and-drop reordering; AI-assisted extraction in Smart Paste (Phase 4); verifying individual facts from the UI (service exists: `setVerification`).
- Import: row limit 5,000 / 5 MB; preview is synchronous (≈ tens of ms per row) – move to a background job for larger files.
- Pagination is offset-based; switch to keyset for very large tables.

## Deferred from Phase 3
- Live Gemini validation (no credentials in the build environment) – run the checklist in docs/RESEARCH.md when a key is configured.
- Search-provider discovery wiring (interface + Brave adapter exist); JS-rendered pages; sitemap-based discovery; PDF sources.
- Production worker on a real serverless host; per-source rate limiting across multiple server instances (limiters are per process).
- Entity-level (not only lexical) claim alignment; multilingual sources.

## Deferred from Phase 4
- Live Gemini quality validation (no key available); production worker for generation jobs; sending / Gmail / LinkedIn automation; reply capture (Phase 6); experiments and A/B (Phase 5); HTML email rendering (interface only).
