import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest, NextResponse } from "next/server";
import {
  MIN_SECRET_LENGTH,
  SESSION_COOKIE,
  SESSION_MAX_AGE_S,
  parseAllowedEmails,
  readSession,
  signToken,
  usableSecret,
  type SessionData,
} from "@/lib/session";

/**
 * Sign-in for the dashboard. Google proves who you are; this app then keeps you
 * signed in with a signed, HttpOnly cookie (see src/lib/session.ts).
 *
 * Who may sign in is decided by ALLOWED_EMAILS, not by "anyone with a Google
 * account". That matters: once Gmail is connected, everyone who can open the
 * dashboard can see the owner's inbox through it. Keep the list to yourself
 * until each person has their own Google connection.
 */

export type Session = SessionData & { iat: number; exp: number };

export function sessionSecret(): string | null {
  return usableSecret(process.env.SESSION_SECRET);
}

export function allowedEmails(): string[] {
  return parseAllowedEmails(process.env.ALLOWED_EMAILS);
}

/** What still needs configuring before sign-in can work. Empty means ready. */
export function authConfigProblems(): string[] {
  const problems: string[] = [];
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI) {
    problems.push("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI must all be set.");
  }
  if (!sessionSecret()) {
    problems.push(
      `SESSION_SECRET must be a random string of at least ${MIN_SECRET_LENGTH} characters (generate one with: openssl rand -hex 32).`
    );
  }
  if (allowedEmails().length === 0) {
    problems.push("ALLOWED_EMAILS must list the Google account(s) allowed to sign in, comma-separated.");
  }
  return problems;
}

/** Absolute URL on this app's own origin (taken from GOOGLE_REDIRECT_URI, never from request headers). */
export function appUrl(path: string): URL {
  const origin = new URL(process.env.GOOGLE_REDIRECT_URI ?? "http://localhost:3000").origin;
  return new URL(path, origin);
}

export function cookieOptions(maxAgeSeconds: number, path = "/") {
  return {
    httpOnly: true,
    sameSite: "lax" as const, // "lax" (not "strict") so the cookie survives the redirect back from Google
    secure: process.env.NODE_ENV === "production",
    path,
    maxAge: maxAgeSeconds,
  };
}

// ---------- reading the session ----------

/** For Server Components. */
export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  return readSession(store.get(SESSION_COOKIE)?.value, sessionSecret(), allowedEmails());
}

/** For pages: returns the session, or sends the visitor to /login and comes back afterwards. */
export async function requireSession(returnTo = "/"): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  return session;
}

/** For Route Handlers. Always check this inside the handler, not just in the proxy. */
export function sessionFromRequest(req: NextRequest): Session | null {
  return readSession(req.cookies.get(SESSION_COOKIE)?.value, sessionSecret(), allowedEmails());
}

// ---------- writing the session ----------

export function startSession(res: NextResponse, data: SessionData) {
  const secret = sessionSecret();
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  res.cookies.set(
    SESSION_COOKIE,
    signToken("session", data, secret, SESSION_MAX_AGE_S),
    cookieOptions(SESSION_MAX_AGE_S)
  );
}

export function endSession(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", cookieOptions(0));
}
