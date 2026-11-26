# 0006 – Persistence: one Postgres schema, two drivers
**Status:** accepted · 2026-11-26 · supersedes the storage part of ADR-0004
- **Production / team use:** PostgreSQL on Neon via `drizzle-orm/neon-serverless` (pooled WebSocket driver – interactive transactions work; `neon-http` cannot). Selected when `DATABASE_URL` is set.
- **Local development (no credentials):** **PGlite** – real Postgres compiled to WASM, persisted to `.data/pglite`. Same schema, same SQL migrations, same constraints, row locks (`SELECT … FOR UPDATE`), partial unique indexes and savepoints. This replaces the Phase 1 JSON file; a JSON store would have needed a second implementation of every constraint.
- **Tests:** in-memory PGlite (`GTM_DB=memory`), real migrations, per-file database.
- **Production never falls back silently:** `GTM_DEPLOYMENT=production` without `DATABASE_URL` throws `ConfigError` at startup (tested). The Next `proxy.ts` additionally refuses to serve a production deployment unless HTTP Basic credentials are configured (interim gate until real auth, Phase 9).
- **Migrations:** Drizzle SQL in `src/db/migrations`. Local mode applies them automatically on first use (idempotent). Production applies them explicitly with `npm run db:migrate` – the app never migrates implicitly against a shared database. Phase 1's never-applied `0000_init` was regenerated for the Phase 2 schema (nothing had been applied anywhere).
- **Tenancy:** `workspace_id` on every tenant table; every service function takes a `Ctx {db, ws, actor}` and filters by it. Phase 2 has a single "default" workspace; Phase 9 resolves it from the session.
- **Instructions moved into Postgres:** draft = `instruction_drafts` (jsonb fields+blocks, `revision` for optimistic concurrency, row-locked on write); versions = append-only `instruction_versions`; audit = `audit_logs`. The pure state machine (`src/lib/instructions/state.ts`) is unchanged; the repository (`src/server/repos/instructions.ts`) wraps it in a transaction. The Phase 1 `master_instructions` table was dropped from the schema (blocks live in the jsonb draft/snapshots – they are versioned as a unit).
- **Legacy import:** `.data/instructions.json` is imported once, automatically in local mode and via `npm run db:import-legacy` otherwise. Idempotent (SHA-256 marker in `audit_logs`), never overwrites existing DB data (`skipped_existing_data`), never edits/deletes the JSON file, reports corrupt files.
## Local vs production differences (documented, not hidden)
| | PGlite (local) | Neon (production) |
|---|---|---|
| Processes | **One** process owns the data dir – stop `next dev` before CLI scripts | Many connections |
| Concurrency | Single connection; transactions serialise | True concurrent transactions (row locks matter) |
| Migrations | Automatic on start | `npm run db:migrate` |
| Backups | Copy `.data/pglite` while stopped | Neon branching / PITR |
| Not integration-tested here | — | Neon driver + pooling (needs credentials) |
