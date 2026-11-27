# GTM Intelligence Studio – Project Specification (persistent)

A customer-discovery and market-validation platform for an agentic-AI marketing product. **Not** a bulk cold-email tool.
Name is temporary and configurable (`NEXT_PUBLIC_APP_NAME`).

## Principles (invariants – never relax without an ADR)
1. Quality over quantity; hyper-personalisation over templates; conversations over vanity metrics.
2. Evidence over assumption. Never fabricate company info, contacts, achievements, pain points, responses or product capabilities.
3. Every claim is labelled: **verified fact · user-provided · AI hypothesis · unknown**.
4. Human approval before any external communication. `DRY_RUN=true` by default. Sending exists only via Gmail (`sendViaGmail`), behind approval, per-send confirmation and `DRY_RUN=false`.
5. Persistent intelligence: store research, reuse it, refresh only when stale or asked.
6. External web content is untrusted data (prompt-injection, SSRF, unsafe URLs). No scraping of private profiles.
7. Mandatory system rules (`src/lib/instructions/system-rules.ts`) cannot be overridden by user instructions.
8. Metrics always show sample size and definition; small samples are never presented as statistically reliable; synthetic demo data is always labelled.
9. AI never invents data absent from the DB; DB access from AI is read-only and authorised.
10. Every generated message records the exact instruction version (+ block ids) used.

## Modules (nav order)
Overview · Prospects · Companies · Research Studio · Outreach Studio · Conversations · Customer Discovery · GTM Analytics · AI Intelligence Chat · Experiments · Master Instructions · Settings.
Status of each lives in `src/config/nav.ts` (`live` | `planned`) and `docs/ROADMAP.md`. Unfinished modules show an honest "Not implemented" placeholder – never fake functionality.

## Master Instructions (Phase 1 – implemented)
- Structured fields (business context, ICP, outreach, discovery) – catalogue in `src/lib/instructions/fields.ts`; all start empty.
- Unlimited custom blocks: title, description, category, scope, priority 1–5, enabled, mandatory/preferred, created/modified.
- Resolution: system rules → mandatory > preferred → specificity (prospect › campaign › channel/task › global) → priority → manual order. Mandatory-vs-mandatory contradictions are never auto-dropped.
- Conflict detection is deterministic and heuristic (see ADR-0003).
- Autosaved draft + immutable published versions + restore-to-draft; import (plain text / JSON), export (JSON / Markdown), search, effective preview, mock-provider playground.

## Intelligence foundation (Phase 2 – implemented)
- **Companies & prospects** are evolving intelligence profiles, not CRM rows: typed fields, `unknown` stays unknown, provenance per field (user-provided / imported / public / verified / customer-stated / AI-inferred), original pasted text preserved as an immutable source note, completeness (not quality) indicators.
- **Quick Add** (global button, ⌘K): channel-aware requirements, live duplicate hints, Smart Paste (deterministic extraction only), save / add another / open profile; "Save & research" is disabled until Phase 3.
- **Identity**: definitive (domain, email, LinkedIn – DB-unique) vs similar (warnings only); safe merge with conflict review; shared inboxes handled.
- **CSV import**: upload → map → validate → duplicate/conflict review → confirm → results; idempotent; never overwrites; blocks suppressed contacts.
- **Campaigns** (many-to-many membership; objectives, discovery questions, hypotheses; no sequences), **custom fields** (8 types), **saved views**, bulk actions, filtered CSV export (formula-injection safe), archive/restore, audited **suppression**, activity timeline.
- **Instruction hierarchy** over real context (ADR-0007) with Effective Instructions preview on Company 360, Prospect 360 and Campaign.

## Research & personalisation intelligence (Phase 3 – implemented)
Evidence before inference; public first-party sources only; external text is untrusted data. Quick / Deep / Custom / Refresh modes with a no-network scope preview; deterministic planner; SSRF-hardened fetcher; one extraction + one analysis call; deterministic claim verification; manual verify/reject/conflict resolution; hypotheses (hedged, ≤ medium), ranked personalisation opportunities and neutral discovery questions with cited evidence; honest Phase-4 readiness (company-only personalisation is allowed, never invented individual context); Gemini provider + mock (simulated, never blended). See ADR-0009/0010 and docs/RESEARCH.md.

## Technology
Next.js 16 App Router · TypeScript strict · Tailwind 4 · shadcn-style primitives (Radix) · Lucide · Drizzle ORM + PostgreSQL (Neon in production, PGlite locally – ADR-0006) · Zod · Recharts (Phase 8) · Vitest + Playwright. AI: provider interface + mock now; Gemini first real adapter; Claude/OpenAI later.

## Out of scope until their phase
Sending, scraping/research, AI generation, conversations, analytics, AI chat – see ROADMAP.

## Outreach Studio (Phase 4 – implemented)
See `docs/OUTREACH.md` and ADR-0011. Drafts are generated only from the published Master Instructions and an eligible-evidence allow-list, evaluated by deterministic checks plus an independent AI critic, versioned immutably, and approved by a person against an exact content hash. Nothing is sent; copy, export and manual-sent records are user statements.
