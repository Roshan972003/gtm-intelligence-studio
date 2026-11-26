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
