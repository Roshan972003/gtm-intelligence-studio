import { newBlock } from "@/lib/instructions/io";
import type { InstructionBlock, InstructionSnapshot } from "@/lib/instructions/types";

export const NOW = "2026-01-01T00:00:00.000Z";
export const blk = (p: Partial<InstructionBlock> = {}) => newBlock({ title: "T", description: "D", ...p }, NOW);
export const snap = (blocks: InstructionBlock[] = [], fields: Record<string, string> = {}): InstructionSnapshot => ({ fields, blocks });
