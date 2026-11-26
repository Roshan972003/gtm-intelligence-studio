# Database guide
Schema: `src/db/schema.ts` (Drizzle). Migrations: `src/db/migrations/*.sql` (+ `meta/`). Decisions: ADR-0006, ADR-0008.

## Local (default – no credentials)
`npm run dev` creates `.data/pglite` and applies migrations automatically. Data persists across restarts. Reset by stopping the server and deleting `.data/pglite` (this destroys local data).
Only one process may open `.data/pglite` at a time: **stop `next dev` before running `db:import-legacy`**.

## Neon / PostgreSQL
```bash
export DATABASE_URL="postgres://…neon.tech/db?sslmode=require"   # never commit
npm run db:migrate              # applies src/db/migrations
```
Then run the app with `DATABASE_URL` set. Production also needs `GTM_DEPLOYMENT=production`, `APP_BASIC_AUTH_USER`, `APP_BASIC_AUTH_PASSWORD` (interim gate – see ADR-0006). **Neon-specific integration tests were NOT executed in Phase 2** (no credentials); everything was run against PGlite, which is real Postgres.

## Changing the schema
1. Edit `src/db/schema.ts` · 2. `npm run db:generate -- --name <what>` · 3. review the SQL · 4. `npm test` (applies all migrations to a fresh in-memory database) · 5. record a significant change in an ADR.

## Importing Phase 1 data
`.data/instructions.json` is imported automatically on first local start. Manual/CI: `npm run db:import-legacy [-- path.json]`. Results: `imported`, `already_imported` (same SHA-256), `skipped_existing_data` (DB already has instructions – nothing overwritten), `corrupt`, `missing`. The JSON file is never modified; keep it as a backup.

## Key constraints (what protects data)
`identity_aliases` UNIQUE(workspace, entity_type, kind, value) · partial UNIQUE on active `suppression_list` rows · UNIQUE(workspace, lower(name)) on campaigns/saved views · UNIQUE(workspace, entity_type, key) on custom field definitions · FK cascades only from workspace; activity events and suppression keep history.

## Backup and restore (local PGlite)
Stop the dev server, then `npm run db:backup` (writes `backups/gtm-<timestamp>.tar.gz`, git-ignored) and copy it somewhere safe. Restore with `npm run db:restore -- backups/<file>.tar.gz` – the current `.data` is moved aside (`.data.before-restore-<ts>`), never deleted. Neon (production) uses Neon's own branching/point-in-time restore.
