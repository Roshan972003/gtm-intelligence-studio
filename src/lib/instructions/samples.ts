import { newBlock } from "./io";
import type { InstructionBlock } from "./types";

/**
 * SYNTHETIC SAMPLE BLOCKS – generic writing hygiene only, no business positioning.
 * Loaded disabled so they never silently affect real output.
 */
export function sampleBlocks(now = new Date().toISOString()): InstructionBlock[] {
  const base = { sample: true, enabled: false } as const;
  return [
    newBlock({ ...base, title: "Keep emails short", description: "Keep cold emails under 120 words and end with one easy-to-answer question.", category: "tone_style", scope: "email", priority: 3, classification: "preferred" }, now),
    newBlock({ ...base, title: "Never use filler openers", description: "Never open with generic flattery or 'I hope this email finds you well'.", category: "content_rules", scope: "global", priority: 4, classification: "mandatory" }, now),
    newBlock({ ...base, title: "Always reference a verified observation", description: "Always include one observation about the recipient's company that is backed by a cited public source.", category: "personalisation", scope: "global", priority: 4, classification: "mandatory" }, now),
    newBlock({ ...base, title: "LinkedIn notes stay brief", description: "Keep connection requests under 300 characters and do not pitch.", category: "tone_style", scope: "linkedin", priority: 3, classification: "preferred" }, now),
  ];
}
