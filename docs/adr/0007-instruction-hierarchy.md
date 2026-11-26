# 0007 – Instruction hierarchy with real context
**Status:** accepted · 2026-11-26 · extends ADR-0003
Layers, lowest to highest specificity: **system rules (immutable) → published global (+ structured fields) → channel/task scopes → campaign → company → prospect** (specificity 1 / 2 / 3 / 4 / 5). Within a layer: mandatory first, then priority 5→1, then manual order.
- Campaign/company/prospect instructions live in `entity_instructions` (not in the versioned global snapshot), so editing them never creates or alters a global version (tested). They resolve as `InstructionBlock`s with `scope` + `scopeTarget = entity id`; `blockApplies` only matches the context's own ids (tested for leakage).
- A prospect inherits its company's instructions and the campaigns of both; origin labels (`global`, `campaign: X`, `company: Y`, `prospect: Z`) are reported per block.
- Only the **published** global version applies; if none exists, `published: null` is reported and only entity instructions + system rules resolve.
- Conflicts: unchanged policy (mandatory-vs-mandatory and exact ties are never auto-resolved, safety violations are excluded). New: `Resolution.status = "blocked"` + `blockingReasons[]` with actionable text; callers (future generation) must treat `blocked` as "needs a human decision".
- Provenance: `Effective.ref = {versionId, versionNumber, contentHash, blockIds}` is ready to store on generated messages. Entity block ids are `ei:<uuid>`.
- Pasted notes, source notes, imported CSV text and (future) research are **data**: only `entity_instructions`, custom blocks and structured Master Instruction fields reach the compiled instruction text.
