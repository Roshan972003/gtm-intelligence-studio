# Outreach Studio (Phase 4)

Entry points: `/outreach` (Studio), `/outreach/library`, `/outreach/bulk`, Prospect 360 / Company 360 → Outreach, Settings → Outreach (senders + limits).

**Flow:** readiness (`buildContext`) → evidence allow-list → deterministic strategy + question ranking → *1 AI generate call* → deterministic validation → *1 AI critique call* → optional bounded refinement → persisted package + drafts + immutable versions → human review/approval → copy / export / manual-sent record.

**Draft states:** requires_review, quality_blocked, manually_edited, ready_for_approval, approved, rejected, archived; orthogonal outreach state: none / copied / manually_sent. Approval is invalidated by any content change, recipient/contact change, suppression/archive, or evidence becoming ineligible.

**Configuration (no business text in code):** product, objectives, tone, mandatory and prohibited content live in Master Instructions. Quoted phrases in the “Prohibited”/“Mandatory” fields and in mandatory blocks are enforced deterministically; other free text is reviewed by the AI critic and listed as “not mechanically checkable”. Limits (variations, threshold 90, max AI calls 4, LinkedIn character limits, batch limit, generic-phrase warnings, weights) are in Settings.

**Provider modes:** mock = everything SIMULATED (templated; says nothing about real writing quality; excluded from stats). Live Gemini = same pipeline; simulated research is excluded from real drafts.

**Known limitations:** lexical alignment is a heuristic; AI-reported “unsupported claims” are treated as hard failures (conservative); generation jobs are in-process (no tested production worker); no reply capture; the score is an internal heuristic, not a predictor.

**Update 2026-11-28:** default pipeline is 4 candidates + critic + 1 refinement round (threshold 95); the recommended draft per person is kept for review. Role-fit and subject rules live in `src/lib/outreach/prompts.ts` (prompt version @10). Emails never ask for a call; when evidence holds no specific fact the email opens with a plain, honest line instead of a hook.
