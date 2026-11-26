# 0003 – Instruction model, resolution and conflict detection
**Status:** accepted · 2026-11-26
- **Empty by default.** Placeholders are guidance only and are never injected into prompts. Empty fields are omitted from compiled instructions (= unknown).
- **Draft vs published.** One mutable draft (autosaved, optimistic-concurrency `revision`) and an append-only list of published versions `{number, snapshot, contentHash}`. Restore copies into the draft only. `contentHash` is an isomorphic FNV-style fingerprint of canonical JSON excluding timestamps (integrity/diff aid, not security).
- **Resolution order:** system rules → mandatory > preferred → specificity (prospect 4, campaign 3, channel/task 2, global 1) → priority 5..1 → manual order.
- **Conflicts.** (a) *Safety*: regex patterns for attempts to override a system rule → block excluded, reported as blocking. (b) *Contradiction*: sentence-level polarity (always/must vs never/avoid) + ≥2 shared key terms on scope-overlapping blocks. (c) avoid-list terms inside mandatory content; mandatory vs prohibited fields; duplicate titles. Outcomes: mandatory beats preferred; preferred vs preferred resolved by specificity then priority; **mandatory-vs-mandatory and exact ties are never auto-resolved** – both kept and flagged.
- **Known limit:** heuristics cannot catch semantic contradictions without shared wording and may over-flag. Detection is advisory; an LLM-assisted pass may be added later but never replaces deterministic checks.
- **Message provenance:** `InstructionRef {versionId, versionNumber, contentHash, blockIds}`; `generated_messages` has matching columns.

> **Update (Phase 2):** a `company` scope was added (hierarchy global < channel < campaign < company < prospect; specificity 1/2/3/4/5) – see ADR-0007.
