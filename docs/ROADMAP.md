# Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | App foundation, design system, shell, Overview, Master Instructions Studio, DB schema/migration, AI provider + mock, tests | **Done** (verification checkpoint) |
| 2 | Companies & prospects: CRUD, CSV import, duplicate detection, tags, campaigns, suppression list; **wire Neon + Drizzle repositories** replacing the JSON store; workspace isolation | Next |
| 3 | Persistent research & evidence engine (safe fetcher, SSRF guard, evidence items with source/excerpt/confidence, staleness) | Planned |
| 4 | Personalisation + outreach generation (Gemini adapter, prompt versions, persistent AI cache/logs) | Planned |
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
