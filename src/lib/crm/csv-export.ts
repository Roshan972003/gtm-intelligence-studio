/** CSV writing with spreadsheet formula-injection protection (OWASP): cells starting with = + - @ TAB CR are prefixed with an apostrophe. */
export function csvSafe(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = Array.isArray(v) ? v.join("; ") : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(columns: { key: string; label: string }[], rows: Record<string, unknown>[]): string {
  const head = columns.map((c) => csvSafe(c.label)).join(",");
  return "﻿" + [head, ...rows.map((r) => columns.map((c) => csvSafe(r[c.key])).join(","))].join("\r\n") + "\r\n";
}
