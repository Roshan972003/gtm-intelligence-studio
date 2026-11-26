# ADR-0011 – Outreach Studio: evidence-gated generation, immutable versions, bound approvals

**Status:** accepted (Phase 4)

## Context
Phase 4 generates email/LinkedIn drafts for customer discovery. The risks are fabricated personalisation, instructions being bypassed, silent edits after approval, and AI output being trusted.

## Decisions
1. **Evidence allow-list per request** (`src/lib/outreach/eligibility.ts`). Only eligible findings reach the model, referenced by short refs (E1…). Excluded: rejected, flagged, simulated (unless the generator is itself the mock), excluded/injection-suspected sources, unresolved contradictions, other company/prospect, expired, low-confidence-unverified, unverified individual achievements. Tiers are never promoted: `verified` (a person), `user_supplied`, `source_backed` (lexical match only → every claim built on it needs human review). Recipient email addresses never go to the model.
2. **Deterministic checks decide; AI only adds.** `checks.ts` maps every sentence to evidence/claim type and raises hard failures (unsupported facts, ineligible evidence, wrong recipient/company, metadata leaks, fake prior communication, unsupported product/sender claims, prohibited/mandatory content, suppression, over-length). The AI critic can lower scores and add failures but never override a deterministic cap. Hard failures override the 0–100 heuristic and cannot be overridden by anyone.
3. **Pipeline budget** (≤4 AI calls): 1 combined strategy+candidates call, 1 independent critique, optional 1 refinement + 1 re-evaluation (only when the recommended draft is below threshold, at most `maxRefineRounds`, never past `maxAiCallsPerPackage`). A revision is adopted only if better and without new hard failures; lineage is kept. Persisting is one transaction, so cancellation/failure leaves no partial draft.
4. **Immutable versions** (`outreach_draft_versions`). Every edit, AI rewrite, composition or restore is a new row; only the evaluation record is refreshable. Approval (`outreach_approvals`) binds the exact content hash + recipient key + channel + evaluation key; it is re-validated on every read and before copy/export/sent-record (content, recipient, suppression, archive, evidence eligibility). Stale approvals are invalidated and demoted, never shown as ready.
5. **Instructions**: published version by default; draft-testing is explicit, labelled and not approvable; temporary instructions are an ephemeral highest-specificity block (safety/conflict-checked like any block). Mandatory/safety conflicts block generation with actionable reasons. Instruction snapshot, block ids, evidence snapshot, prompt versions and model are stored on the package.
6. **Cache isolation**: salt = instruction hash + evidence hash + context version + strategy + question + assets + limits (+ prompt version/provider/model in the runner key). Regeneration bypasses explicitly.
7. **No sending.** Copy/export/“recorded as sent” are user statements; provider-accepted/delivered are not produced (reserved for Phase 6).

## Consequences
Source-backed claims need a human acknowledgement (or verifying the finding). Manual edits that add new facts are blocked unless backed by eligible evidence. Generation jobs run in-process locally; a production worker for them is not built or tested.
