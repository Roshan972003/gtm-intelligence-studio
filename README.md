# GTM Intelligence Studio
AI-assisted customer discovery & GTM intelligence (temporary name – set `NEXT_PUBLIC_APP_NAME`).

```bash
npm install
npm run dev        # http://localhost:3000 – no API keys, DB or paid services needed
npm run check      # lint + typecheck + tests + production build
```
Phase 1 data lives in `.data/instructions.json` (gitignored). `DRY_RUN` is on and nothing is ever sent.
See `CLAUDE.md`, `docs/SPEC.md`, `docs/ROADMAP.md`, `docs/adr/`.
