"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { R } from "@/app/actions/crm";

/** Runs a server action, tracks pending/error, refreshes server data on success. */
export function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  async function run<T>(fn: () => Promise<R<T>>, o: { refresh?: boolean; onOk?: (d: T) => void } = {}): Promise<R<T>> {
    setError(null); setFieldErrors({});
    let res: R<T>;
    try { res = await fn(); } catch { res = { ok: false, error: "Could not reach the server.", code: "network" }; }
    if (res.ok) { o.onOk?.(res.data); if (o.refresh !== false) start(() => router.refresh()); }
    else { setError(res.error); setFieldErrors(res.fieldErrors ?? {}); }
    return res;
  }
  return { run, pending, error, fieldErrors, setError };
}
export function ErrorNote({ error }: { error: string | null }) {
  return error ? <p role="alert" className="rounded-md bg-danger-soft px-2.5 py-1.5 text-xs text-danger">{error}</p> : null;
}
