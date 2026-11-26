export type ErrorCode = "validation" | "duplicate" | "not_found" | "suppressed" | "conflict" | "forbidden" | "rate_limited";
export class DomainError extends Error {
  constructor(public code: ErrorCode, message: string, public extra: { existingId?: string; existingType?: "company" | "prospect"; fieldErrors?: Record<string, string> } = {}) { super(message); this.name = "DomainError"; }
}
export const isDomainError = (e: unknown): e is DomainError => e instanceof DomainError;
