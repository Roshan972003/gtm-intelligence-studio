/** Small isomorphic FNV-1a (64-bit via two 32-bit lanes) – an integrity fingerprint, not a security hash. */
export function fingerprint(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
    h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/** Deterministic JSON (sorted keys) so equal content gives equal fingerprints. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Block content without volatile timestamps – used for change detection and hashing. */
export function withoutTimes<T extends { createdAt?: string; updatedAt?: string }>(b: T): Omit<T, "createdAt" | "updatedAt"> {
  const c = { ...b } as Record<string, unknown>;
  delete c.createdAt; delete c.updatedAt;
  return c as Omit<T, "createdAt" | "updatedAt">;
}
