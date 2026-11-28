# Integrations (Apollo · Gemini · Gmail)

Settings → Integrations shows status and test buttons. Secrets live only in `.env.local` (see `.env.example`); restart after changing.

## Apollo (verified against docs.apollo.io)
- Auth `x-api-key`; test `GET /api/v1/auth/health`; search `POST /api/v1/mixed_people/api_search` (0 credits, query-string params, **no emails**; has titles, seniorities, domains, keywords — **no department filter**, so department is sent as a keyword); reveal `POST /api/v1/people/match?id=…` (1 credit per email; phone +8 and waterfall are never requested: `reveal_phone_number`, `reveal_personal_emails`, `run_waterfall_*` are sent as `false`).
- Flow: Company → People → Find contacts → select → shows "up to N credits" → Reveal. Contacts are created only when a business email is returned, de-duplicated by email, refused if suppressed, and cached by Apollo id (`apollo_people`) so a person is never revealed (charged) twice. Apollo's email status is stored as a vendor signal, never as "verified".
- Rate limits differ between pages of Apollo's docs; the app rate-limits locally and surfaces Apollo's 429 `retry-after`.

## Gemini grounding (optional, default off)
Settings → AI → "Use Google Search grounding". One extra call per fresh research run (cached 7 days per company) finds public page URLs; those are fetched by the safe fetcher and verified like any other source. The grounded answer text is never used as evidence.

## Gmail
- Create a Google Cloud OAuth *Web application* client; add redirect URI `<app origin>/api/integrations/gmail/callback`; set `GOOGLE_CLIENT_ID/SECRET`. Scopes: `gmail.send` + `gmail.readonly` (needed to read replies to threads we sent). Tokens are AES-256-GCM encrypted (`INTEGRATION_ENCRYPTION_KEY`; local dev falls back to a generated `.data/integration.key`). While the OAuth app is in "Testing", Google expires refresh tokens after 7 days (reconnect when prompted).
- **Sending is off by default**: with `DRY_RUN` unset/true, "Send via Gmail…" runs every check and delivers nothing. Real sending requires `DRY_RUN=false`.
- Send order: you confirm the exact text (hash) → approval re-validated (content, recipient, evidence) → suppression/archive → DRY_RUN → duplicate/uncertain guard → `pending` row (unique index) → Gmail. A timeout/5xx leaves the attempt `uncertain`; the next attempt (or "Check send status") asks Gmail for the message by `Message-ID` before anything is re-sent.
- Inbox → "Sync replies from Gmail": imports only replies from the recipient in threads we sent (de-duplicated by Gmail message id; auto-replies/bounces skipped) as normal replies, so analysis, insights and chat work unchanged. Opt-out phrases in the new text suppress the contact. The app never sends AI-written replies.

- Scheduled reply import: `GET /api/cron/replies` (bearer `CRON_SECRET`; excluded from the basic-auth proxy) calls `syncReplies` every 10 minutes via `.github/workflows/sync-replies.yml`. Read-only; opt-outs still suppress. The 10-minute cadence relies on GitHub's scheduler, which can run late.

Limitations: not tested against live Apollo/Gmail (mocked contracts); Gmail search indexing can lag a few seconds, so "not found" on reconcile is best-effort; sync is manual and fetches up to the 100 most recent sent threads.

## Tracking & analytics (docs: Insights page)
- Definitions: *prospect-level* rates divide unique prospects by **unique contacted prospects** (recorded sends: Gmail, manual log, manual inbox "sent"); *message-level* counts (sent, accepted by Gmail, replies, auto replies, bounces, opens) are shown separately. "Accepted by Gmail" means the Gmail API accepted the message – not that it was delivered or read. Automatic replies and bounces are never human responses; responders who were never recorded as contacted are listed separately and excluded from rates.
- Classes: bounce / automatic reply / opt-out are rule-based (headers, mailer-daemon, phrases); the other eight come from the analysis call and are only used when a real (non-mock) provider produced them. Discovery answer rate = answered + partial answer; actionable = those + positive interest, requested information, referral, pilot interest.
- Question-level: configured questions (AI Instructions field `discovery.questions` + active discovery questions, max 10) are passed to the same analysis call; an answer counts only with a verbatim customer quote, otherwise it is shown as *unverified*.
- Comparisons by strategy/subject/channel/industry/designation are observational (not randomised); groups under 10 are flagged.
- Open tracking: Settings → Integrations, needs `OPEN_TRACKING_BASE_URL` (public HTTPS that reaches `/api/t/<token>`, which bypasses the basic-auth gate by design). Stores only first/last open time and a counter; opens within 10 s of sending are ignored; estimates only. Real sending without it is unaffected.
- Exports: `/api/export/discovery?type=metrics|questions|insights` (current filters are applied).

## Hunter + Serper (primary sourcing; Apollo optional)
- **Serper → companies** (`Companies → Find companies`): `POST https://google.serper.dev/search` with `X-API-KEY`, body `{q, num, gl}`; 1 credit per fresh search, identical searches cached 24 h. Directories, social and media sites are filtered out; domains de-duplicated; known companies flagged. *This contract is from Serper's public examples; its docs site was unreachable for verification – the first live search confirms it.*
- **Hunter → contacts** (`Company → People → Find contacts`): `GET /v2/domain-search` (verified in Hunter's docs) with `X-API-KEY`, `type=personal`, optional department/seniority, `limit ≤ 10` (Free plan: limit+offset ≤ 10). The search is the paid step (1 credit, only when it returns results; cached 7 days = free repeats); emails come back with the people, so **adding contacts is free**. Contacts are created only from the stored search, refused if suppressed, de-duplicated by email, and the email status/confidence is kept as an unverified vendor signal. `GET /v2/account` (free) powers the Test button and shows searches left.
- Apollo stays available as an optional source, used only when no Hunter key is set. Its search hides last names, so it cannot feed Hunter's Email Finder without spending Apollo credits.
- Flow: Find companies → add → open company → Find contacts → add → Research → Generate → Approve → Send (DRY_RUN first).
