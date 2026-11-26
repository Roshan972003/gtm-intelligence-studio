import { normalizeUrl } from "./normalize";
import type { FieldType } from "./types";

export type FieldDef = { key: string; label: string; fieldType: FieldType; options: string[] };
export type ValidationResult = { ok: true; value: unknown } | { ok: false; error: string };

export const slugKey = (label: string) => label.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50);

const isRealDate = (s: string) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };

/** Empty values mean "unknown" and are removed, never stored as "" / false. */
export function validateCustomValue(def: FieldDef, raw: unknown): ValidationResult {
  if (raw === null || raw === undefined || raw === "" || (Array.isArray(raw) && raw.length === 0)) return { ok: true, value: null };
  switch (def.fieldType) {
    case "short_text": { const s = String(raw).trim(); return s.length > 500 ? { ok: false, error: "Max 500 characters" } : { ok: true, value: s }; }
    case "long_text": { const s = String(raw).trim(); return s.length > 10000 ? { ok: false, error: "Max 10,000 characters" } : { ok: true, value: s }; }
    case "number": { const n = typeof raw === "number" ? raw : Number(String(raw).trim()); return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: "Must be a number" }; }
    case "date": { const s = String(raw); return isRealDate(s) ? { ok: true, value: s } : { ok: false, error: "Use a real date as YYYY-MM-DD" }; }
    case "boolean": return typeof raw === "boolean" ? { ok: true, value: raw } : raw === "true" ? { ok: true, value: true } : raw === "false" ? { ok: true, value: false } : { ok: false, error: "Must be yes or no" };
    case "single_select": return def.options.includes(String(raw)) ? { ok: true, value: String(raw) } : { ok: false, error: "Not one of the allowed options" };
    case "multi_select": {
      const arr = Array.isArray(raw) ? raw.map(String) : [String(raw)];
      return arr.every((v) => def.options.includes(v)) ? { ok: true, value: [...new Set(arr)] } : { ok: false, error: "Contains a value that is not an allowed option" };
    }
    case "url": { const u = normalizeUrl(String(raw)); return u ? { ok: true, value: u } : { ok: false, error: "Must be a valid http(s) URL" }; }
  }
}

/** Validate a whole `custom` object against definitions. Unknown keys are rejected (no silent data loss). */
export function validateCustom(defs: FieldDef[], values: Record<string, unknown>): { ok: true; value: Record<string, unknown> } | { ok: false; errors: Record<string, string> } {
  const out: Record<string, unknown> = {}; const errors: Record<string, string> = {};
  const byKey = new Map(defs.map((d) => [d.key, d]));
  for (const [k, v] of Object.entries(values)) {
    const def = byKey.get(k);
    if (!def) { errors[k] = "Unknown custom field"; continue; }
    const r = validateCustomValue(def, v);
    if (!r.ok) errors[k] = r.error; else if (r.value !== null) out[k] = r.value;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: out };
}
