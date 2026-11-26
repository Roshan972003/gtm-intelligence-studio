import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export const cn = (...i: ClassValue[]) => twMerge(clsx(i));
/** Deterministic (UTC, fixed locale) so server and client render identical text – no hydration mismatches. */
const fmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
export const formatDate = (iso: string) => `${fmt.format(new Date(iso))} UTC`;

/** Age in days. Lives here (not inline in a server component) because Date.now() is impure during render. */
export const ageDays = (d: Date | string) => (Date.now() - new Date(d).getTime()) / 86400000;
