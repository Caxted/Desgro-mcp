import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, parseAllowedEmails, readSession, usableSecret } from "@/lib/session";

/**
 * First gate: a quick, cookie-only check that bounces signed-out visitors before
 * any page renders. It is NOT the only gate. Next.js is explicit that a proxy can
 * be bypassed by a refactor or a missed matcher, so every page and API route also
 * verifies the session itself (requireSession / sessionFromRequest).
 */

// Reachable without a session. /api/mcp and /api/tally/push are each protected by their own Bearer key instead.
// /.well-known and /api/oauth are how Claude signs in: public by design, and they give nothing without the owner's Allow.
// /manifest.webmanifest is the "install as an app" file: browsers fetch it without cookies, and it holds only the app's name and icons.
const PUBLIC_PATHS = ["/login", "/api/auth", "/api/mcp", "/api/tally/push", "/api/oauth", "/.well-known", "/manifest.webmanifest"];

const isPublic = (pathname: string) =>
  PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();

  const session = readSession(
    req.cookies.get(SESSION_COOKIE)?.value,
    usableSecret(process.env.SESSION_SECRET),
    parseAllowedEmails(process.env.ALLOWED_EMAILS)
  );
  if (session) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }

  const login = new URL("/login", req.nextUrl);
  if (req.method === "GET") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except Next's own static files and public/ images.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
