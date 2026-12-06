import { NextResponse, type NextRequest } from "next/server";

/**
 * Deployment guard (ADR-0006). Local development is open on localhost. When GTM_DEPLOYMENT=production the app holds prospect PII,
 * so every request must pass HTTP Basic auth (APP_BASIC_AUTH_USER / APP_BASIC_AUTH_PASSWORD). If credentials are not configured the
 * app refuses to serve rather than run unauthenticated. This is an interim gate – Phase 9 replaces it with real user auth + roles.
 */
export function proxy(req: NextRequest) {
  if (process.env.GTM_DEPLOYMENT !== "production" || process.env.APP_BASIC_AUTH_DISABLED === "true") return NextResponse.next();
  const user = process.env.APP_BASIC_AUTH_USER; const pass = process.env.APP_BASIC_AUTH_PASSWORD;
  if (!user || !pass) return new NextResponse("Authentication is not configured. Set APP_BASIC_AUTH_USER and APP_BASIC_AUTH_PASSWORD.", { status: 503 });
  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    try {
      const [u, ...rest] = atob(header.slice(6)).split(":");
      if (safeEq(u, user) && safeEq(rest.join(":"), pass)) return NextResponse.next();
    } catch { /* fall through */ }
  }
  return new NextResponse("Authentication required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="GTM Intelligence Studio"' } });
}
function safeEq(a: string, b: string) { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; }
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|api/t/|api/cron/).*)"] };
