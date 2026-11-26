# GTM Intelligence Studio
AI-assisted customer discovery & GTM intelligence (temporary name – set `NEXT_PUBLIC_APP_NAME`).

```bash
npm install
npm run dev        # http://localhost:3000 – no API keys, DB credentials or paid services needed
npm run check      # lint + typecheck + unit/integration tests + production build
npm run test:e2e   # Playwright journeys (npx playwright install chromium once)
```
Data is stored in a local Postgres (PGlite) under `.data/` (gitignored) and persists across restarts. `DRY_RUN` is on and nothing is ever sent.
Docs: `CLAUDE.md` · `docs/SPEC.md` · `docs/ROADMAP.md` · `docs/DATABASE.md` · `docs/ENVIRONMENT.md` · `docs/adr/`.
