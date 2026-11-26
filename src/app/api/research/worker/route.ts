import { getContext } from "@/server/db/context";
import { handleWorker } from "@/server/research/worker";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function POST(req: Request) { return handleWorker(req, await getContext()); }
