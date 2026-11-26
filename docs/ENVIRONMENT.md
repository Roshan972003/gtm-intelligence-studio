# Environment variables
| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_APP_NAME` | GTM Intelligence Studio | Product name (public) |
| `DRY_RUN` | `true` | Sending safety flag; no send code exists yet |
| `AI_PROVIDER` | `mock` | Only `mock` implemented |
| `DATABASE_URL` | – | Neon/Postgres. If set, used instead of PGlite |
| `GTM_DATA_DIR` | `.data` | Local data folder (PGlite in `<dir>/pglite`, legacy `instructions.json`) |
| `GTM_DB` | – | `memory` = in-memory PGlite (tests) |
| `GTM_DEPLOYMENT` | – | `production` ⇒ requires `DATABASE_URL` **and** basic-auth credentials |
| `APP_BASIC_AUTH_USER` / `APP_BASIC_AUTH_PASSWORD` | – | Interim access gate for production (replace with real auth in Phase 9) |
Never commit real values. Only `.env.example` is tracked.
| `GEMINI_API_KEY` | – | Server-side only; never sent to the browser or stored. Restart to change |
| `GEMINI_MODEL` | – | Default model id (verify with Settings → Test connection; never assumed). Can be overridden in Settings |
| `GEMINI_PRICE_INPUT_PER_M` / `GEMINI_PRICE_OUTPUT_PER_M` | – | USD per million tokens; without them cost is "unknown" |
| `RESEARCH_USER_AGENT` | GTMStudioResearchBot/1.0 | User agent for research fetches |
| `RESEARCH_EXECUTION` | – | `worker` = do not run jobs in-process; use `/api/research/worker` |
| `RESEARCH_WORKER_TOKEN` | – | Bearer token for the worker endpoint (disabled if unset) |
| `GTM_RESEARCH_FIXTURES` | – | Directory of fixture sites for offline tests/demos (ignored in production) |

Phase 4 adds no environment variables: outreach limits, sender profiles and the quality threshold live in Settings → Outreach (`workspace_settings.extra.outreach`). AI keys stay server-side and are never exposed to the browser.
