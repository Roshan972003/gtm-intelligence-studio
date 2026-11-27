"use server";
import { z } from "zod";
import { guard, wrap, type R } from "./wrap";
import { rateLimit } from "@/server/services/rate-limit";
import { quickSearch } from "@/server/services/search";

export type { R };
/** Read-only record search for the command bar. */
export const quickSearchAction = async (q: unknown) => wrap(async (c) => { rateLimit(`qsearch:${c.ws}`, 120, 60_000); return quickSearch(c, guard(z.string().max(80), q)); });
