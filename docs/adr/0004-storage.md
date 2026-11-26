# 0004 – Phase 1 storage
**Status:** accepted · 2026-11-26
No credentials may be required to run Phase 1, so instruction state persists in `.data/instructions.json` (gitignored; override with `GTM_DATA_DIR`). Writes are atomic (tmp+rename) and serialised by an in-process mutex; corrupt files are renamed aside, never deleted. Single-process, single-user only.
The Drizzle schema (`src/db/schema.ts`) already models the full product incl. `master_instructions`, `instruction_versions`, `instruction_drafts`; migration `0000_init.sql` is generated but **not applied anywhere**. Phase 2 introduces repository interfaces with Neon implementations and a one-off importer from the JSON file. Every tenant table has `workspace_id`; `lower(email)` is unique per workspace for prospects (duplicate-outreach prevention).
Schema notes: enums for scope/classification/evidence kind/confidence; evidence items carry source, excerpt, kind, confidence, retrieved_at; `experiment_assignments` has a unique (experiment, prospect) index so a prospect never receives competing variants; `suppression_list` is separate from prospects so suppression survives prospect deletion.

> **Update (Phase 2):** the JSON-file storage described here was replaced by PGlite/Postgres (ADR-0006). The schema notes below remain accurate for the entities listed; `master_instructions` was dropped in favour of jsonb draft/snapshots.
