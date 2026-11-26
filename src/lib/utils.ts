import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export const cn = (...i: ClassValue[]) => twMerge(clsx(i));
/** Deterministic (UTC, fixed locale) so server and client render identical text – no hydration mismatches. */
const fmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
export const formatDate = (iso: string) => `${fmt.format(new Date(iso))} UTC`;
