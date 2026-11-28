# Changelog

## 0.8.0 – Better drafting, review queue, demo, chatbot, scheduled replies (2026-11-28)
### Added
- Home: "Drafts to review" (best draft per person) and "Follow-ups due" cards, "Review next" in the Outreach Studio, reply playbook hints in conversation replies (declines get a fixed, polite reply), CRM landscape and scorecard in Insights, printable research report (`/discovery/report`, CSV export).
- Demo mode (`/demo`, sample data only) and a project chatbot (`askProject`) that answers questions about the whole project from a knowledge digest plus live funnel counts.
- `scripts/find-and-draft.ts` (find firms via search + Hunter, draft one email each), `scripts/redraft.ts` (re-research with grounded recent-news discovery and regenerate), `scripts/apply-context.ts` (publishes the student-research instructions, sender and limits).
- Scheduled reply import: `GET /api/cron/replies` (bearer `CRON_SECRET`, outside the basic-auth proxy) run every 10 minutes by `.github/workflows/sync-replies.yml`. Read-only; it never sends.
### Changed
- Drafting: hook-first emails, role-fit questions, specific 3-7 word subjects, honest plain opener when the evidence holds no specific fact, 4 candidates + critic + 1 refine round, threshold 95, recommended draft kept for review. Prompt versions bumped to `@10`.
- Email only: no call or meeting asks (banned words: call, phone, Zoom, meeting, 15 minutes). The sentence "I'm not selling anything" is removed. Signature adds "Bengaluru, India".
- Contact policy: max 2 emails per person, now at least 2 days apart (was 5). A follow-up is drafted on demand from Home once due; it is never sent automatically.
- Finder no longer filters by firm size; DB pool tolerates dropped Neon connections; scripts survive network errors.
- Production `DRY_RUN=false` (explicit request); every send still needs per-email confirmation of the exact content hash.
### Known limits
- Hunter free plan quota limits discovery (22 firms drafted, not 100). Apollo API is not available on the trial plan. Some firms have thin public evidence, so their drafts use a plain opener.

## 0.7.1 – Hunter + Serper sourcing (2026-11-27)
- Find companies via Serper web search; find contacts via Hunter domain search (credit-aware, cached, suppression-safe); Apollo seniority mapped to the CRM scale; Apollo optional.

## 0.7.0 – Outreach tracking & analytics (2026-11-27)
### Added
- Gmail sync records bounces (hard bounces suppress the address), automatic replies and opt-outs separately from human replies; response classes (11) stored per message (rules for bounce/auto-reply/opt-out, Gemini for the rest) and question-level answers mapped to configured discovery questions (verbatim quote required), all inside the existing single analysis call + cache.
- Insights: outreach funnel, unique human reply / discovery answer / actionable / bounce / opt-out rates (unique contacted prospects as denominators), response time, weekly trend, industry/designation/strategy/channel/subject comparisons (observational, n shown), question-level table, missing-data panel, clickable charts with drill-down to verbatim responses, filters, CSV exports (metrics, questions, insights).
- AI Chat uses outreach metrics, verbatim responses and question coverage; charts are drawn from stored data by series name only.
- Optional open tracking (off by default; needs OPEN_TRACKING_BASE_URL over HTTPS; opaque token, timestamp + counter only; labelled estimate).

## 0.6.0 – Integrations: Apollo, Gmail, grounded discovery (2026-11-27)
### Added
- Apollo find-contacts (free search, credit-confirmed email reveal, caching, suppression, no phone/waterfall), Gmail OAuth (encrypted tokens), guarded Send via Gmail (DRY_RUN default), reply sync with de-duplication and opt-out suppression, optional Gemini Google Search grounding for source discovery, Settings → Integrations.
### Changed
- Gemini output reliability: JSON structure sent to the model, low thinking for Gemini 3, bare-array tolerance, chat citation parsing.

## 0.5.0 – Accelerated MVP: inbox, analysis, insights, chat (2026-11-26)
- Inbox: record replies / full conversations / notes (verbatim, per channel and date), per-prospect history, suggested next reply (copy only; refuses suppressed contacts).
- Analyse Conversation: one structured AI call; quotes verified verbatim (explicit vs AI interpretation); willingness-to-pay / pilot interest only when quoted; unchanged content reuses the stored analysis.
- Insights: counts with defined reply-rate denominator, distinct-respondent themes, filters, drill-down to quotes, CSV exports. AI Chat: retrieval-grounded answers with source references and persisted history.
- Home shows real-AI setup instructions when the mock provider is active.

## 0.4.1 – Phase 4.5: simpler UI (2026-11-26)
- Navigation grouped into Home, Contacts, Outreach, Inbox, Insights, AI Chat, AI Instructions, Settings (all existing routes kept; unbuilt modules marked "Soon").
- Home is one form: company + recipient email → research → drafts (chains existing services; cache, budgets and safety gates apply; real progress).
- Outreach Studio is message-first (Email / LinkedIn / Follow-ups, recommended version, quick + plain-language AI edits, Approve / Copy); evidence, scores, versions and copilot moved into Options / Details drawers.
- Contacts tabs (People, Companies, Campaigns, Import, Duplicates); AI Instructions simple view (free text) with the structured editor under Advanced.

## 0.4.0 – Phase 4: Outreach Studio (2026-11-26)
### Added
- Evidence eligibility with a per-request allow-list (verified / user-supplied / source-backed tiers), personalisation context builder, generation readiness (ready / limited / needs info / blocked), deterministic strategy and discovery-question ranking.
- Generation pipeline (at most 4 AI calls: combined generate, independent critique, bounded refinement + re-evaluation), three materially different email variations, LinkedIn notes/messages, conditional follow-ups, on-demand variations, persistent cache with instruction/evidence/strategy-aware salts.
- Deterministic quality gate (hard failures override the internal 0–100 heuristic), claim-level evidence mapping, company-name substitution test, independent AI critic.
- Immutable draft versions, human approval bound to content hash + recipient + channel, automatic invalidation/stale detection, manual copy/sent logging, formula-safe CSV export, library.
- Outreach Studio (3-panel), inline writing assistant, per-prospect copilot (propose, then explicit apply), comparison, sender profiles, bulk generation jobs (preview, confirm, persisted progress, cancel, retry), Prospect/Company 360 integration, overview stats.
### Changed
- Replaced the Phase 1 message stubs. `resolveEffective` accepts temporary blocks and an explicit draft-testing mode. Smart Paste apply reports individual vs company counts.
### Fixed
- Signature appending is idempotent. Smart Paste “individual evidence 0” was company-scope items (no person named in the text); the UI now says so, and prospect-scope evidence appears immediately (regression test).

## 0.3.0 – Phase 3: research & personalisation intelligence (2026-11-26)
### Added
- Gemini provider (structured JSON, header-auth, bounded retries, error classification, token usage, optional pricing, model discovery/health test) beside the mock provider; persistent AI cache + request log; prompt-version-aware cache keys.
- SSRF-hardened fetcher (public IPs only, DNS pinning, per-hop redirect validation, size/decompression/timeouts, robots.txt, per-domain/global limits) with controlled fixture mode.
- Deterministic research planner, Quick/Deep/Custom/Refresh modes, persistent resumable jobs (queued → … → completed/partial/failed/cancelled/cache_hit), cancel/retry, worker endpoint, stale-job recovery, duplicate-run prevention.
- Evidence store (sources with versions, findings with excerpts, verification state, conflicts), deterministic claim verification, hypotheses / ranked personalisation opportunities / neutral discovery questions, research-quality heuristic.
- Research Studio, run detail, source library, Company 360 Research tab, Prospect 360 Intelligence tab, AI-assisted Smart Paste (review → apply), fact verification & conflict resolution UI, Quick Add "Save & research", provider/research settings, overview research metrics.
### Changed
- `addFact` gained a research mode (never supersedes user-provided or verified values). `formatDate`, email extraction hardened. Phase 1 `research_*`/`evidence_items` stub tables replaced.
### Fixed during verification
- Quadratic email regex in Smart Paste; reused homepage lost link discovery; deeper runs were wrongly "nothing new"; reused pages were re-fetched before discovery; import tiles etc. (see Phase 2).

## 0.2.0 – Phase 2: intelligence foundation (2026-11-26)
### Added
- PostgreSQL persistence: PGlite locally (credential-free, persistent) / Neon in production; SQL migrations; workspace-scoped services; production refuses local fallback; Phase 1 JSON instructions migrated safely (idempotent, never overwrites).
- Companies and Prospects modules with 360 profiles (8/9 tabs), provenance badges, completeness + research-readiness, manual status with provenance, custom fields, tags, priority, archive/restore, guarded permanent delete.
- Global Quick Add (+ command palette), Smart Paste (deterministic), duplicate & identity resolution (DB-unique aliases), potential-duplicate review and safe merge.
- CSV import wizard (mapping, validation, conflict review, idempotent, per-row savepoints), sample template, filtered CSV exports (formula-injection safe), profile JSON export.
- Campaigns (membership, objectives, questions, hypotheses), saved views, column visibility, bulk tag/campaign/archive, pagination/sorting/filters in SQL.
- Suppression (email/prospect/domain/company), `contactEligibility` gate, audited lifting, activity timeline.
- Instruction hierarchy with company/campaign/prospect scopes, Effective Instructions preview, `blocked` status with actionable reasons.
- Overview dashboard with real persisted metrics; Settings: custom fields + suppression list.
- Interim production access gate (`proxy.ts` Basic auth).
### Changed
- Specificity: global 1 < channel 2 < campaign 3 < company 4 < prospect 5 (Phase 1 had prospect 4).
- Dates render in deterministic UTC (fixes hydration mismatches).
- `master_instructions` table removed from the schema (draft/snapshots are jsonb).
### Fixed during verification
- Correlated subqueries lost table qualifiers (wrong people counts / suppression filters); invalid calendar dates accepted; first-run crash without `.data`; remounting form dropped focus; unassociated form labels; import tiles read wrong count keys; company-only rows in combined imports skipped conflict detection.

## 0.1.0 – Phase 1 (2026-11-26)
### Added
- Next.js 16 / TypeScript strict / Tailwind 4 app with light + dark design system, collapsible sidebar, mobile drawer, ⌘K command palette (navigation).
- Overview dashboard with real setup progress (no synthetic data).
- Master Instructions Studio: structured fields, unlimited custom blocks (CRUD, duplicate, reorder, enable/disable, priority, scope, category, mandatory/preferred), autosave draft, publish, version history, restore, plain-text + JSON import, JSON/Markdown export, search, conflict detection, effective-instruction preview, mock-provider playground.
- Non-overridable system safety rules; user blocks that violate them are excluded and reported.
- Drizzle Postgres schema (all planned entities) + generated migration `0000_init`.
- AI provider interface, deterministic mock provider, validated/retrying/cached/logged runner.
- Vitest unit + integration tests; Playwright smoke spec.
### Changed
- Disabled `cacheComponents`/`partialPrefetching` from the scaffold (ADR-0002).
