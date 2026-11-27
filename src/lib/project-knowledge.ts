/** Curated digest of the whole project. The project chatbot answers ONLY from this text plus live counts, and says so when something is not covered. */
export const PROJECT_KNOWLEDGE = `
PURPOSE
GTM Intelligence Studio is a customer-discovery outreach platform built by two students, Roshan and Divyatej (Mesa School of Business). It is market research for an early-stage agentic AI company; the company is not named in emails and no product is offered. Goal: learn how US accounting, tax, legal and compliance firms run client and prospect outreach, what marketing CRM or tools they use (or whether they use any), what they love, where the friction is, how they manage campaigns, how they track and analyze results, and their pain points. The emails are research requests, not sales pitches.

THE FLOW (what the app does, in order)
1. Find firms: web search (Serper or SerpApi) finds candidate firms; an AI gate screens out directories, vendors, associations, media and non-US sites. Hunter finds one named senior contact per firm (domain search costs 1 credit and is cached 7 days; adding the contact is free). Apollo is optional and was blocked by plan.
2. Research: the app reads the firm's own site and, with grounded discovery on, searches for news from the last 12 months about the firm and the person (acquisitions, new offices, leadership changes, awards, talks). Pages are fetched through a safe fetcher; page text is treated as data, never instructions. Findings are checked against the source text; only a person can mark a finding verified.
3. Draft: one AI call writes candidate emails from an evidence allow-list (the model never sees the recipient's email address), then deterministic checks and an independent AI critic review them. Hard failures (invented facts, missing mandatory phrases, wrong recipient, too long) block a draft and cannot be overridden. The critic can only lower scores.
4. Review and approve: drafts are immutable versions. Approval is bound to the exact content hash, recipient and channel; any edit cancels it. A scorecard checklist shows the rules (students intro, pain points, marketing CRM question, closing line, word limit). A Review next queue and a follow-ups-due list on Home guide the day.
5. Send: the only send path is Gmail (OAuth, tokens encrypted AES-256-GCM). Guard order is fixed: explicit confirmation of the exact text, approval re-validation, eligibility and suppression, contact policy, DRY_RUN, duplicate guard, then send. DRY_RUN is ON by default, so nothing is really sent until it is turned off deliberately. Contact policy: at most 2 emails per person, at least 5 days apart. AI-written replies are never auto-sent.
6. Replies: synced from Gmail only for threads we sent and only from the recipient, de-duplicated. Bounces and auto-replies are detected by rules; an opt-out suppresses the contact permanently (never auto-lifted).
7. Analysis: one structured AI call per conversation extracts findings, pain points, workflow, fit, signals, CRM usage, and per-question answers. Every quote is verified word for word against the reply; unverifiable quotes are dropped. Replies are classified into 11 classes (answered discovery, partial answer, positive interest, requested info, objection, referral, not interested, pilot interest, automatic reply, bounce, opt-out).
8. Insights: funnel (contacted, accepted, opened estimate, replied, answered, actionable, pilot interest), response classes, CRM landscape (who uses what, loves, friction), breakdowns by industry and role, drill-down to the customer's own words, CSV exports, a Markdown research report, and an AI chat that answers from stored evidence with citations. Mock/simulated data is excluded from real stats.

EMAIL RULES (enforced)
Greet warmly by first name; say "We're Roshan and Divyatej" and that we are students; mention pain points; ask whether they use anything at all as a marketing CRM (and what they love or find frustrating, or what is in the way); end with "It will be really helpful to understand your answer."; under 110 words; open with one recent, specific, checkable fact about the firm or person from evidence; never invent facts; never name the company or mention AI.

TECH
Next.js 16 App Router, TypeScript, Tailwind 4, Drizzle ORM, PGlite locally and Neon Postgres in production, Vitest and Playwright tests, Gemini (gemini-3-flash-preview) for AI, deployed on Vercel at gtm-intelligence-studio.vercel.app behind basic auth, code on GitHub (private). Secrets are server-side only and never committed.

SAFETY
Human approval before any external communication; DRY_RUN default on; suppression is never lifted automatically; nothing is deleted without confirmation; open tracking is optional and off by default (opens are only estimates); individual firms and people are not named in any write-up without permission.

STATUS (be honest)
Working: find, research, draft, review, Gmail connect, reply sync, analysis, insights, demo mode. Pending or owner actions: supervisor confirmation of ethics and postal address, rotating the API keys that were pasted in chat, turning open tracking on (optional), turning DRY_RUN off only when ready. Some redrafts after the instruction change are incomplete (a few firms still have older drafts; two research runs got stuck). Tests: 490 unit and 34 end-to-end pass.
`;
