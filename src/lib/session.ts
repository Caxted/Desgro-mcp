import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

/**
 * Pure helpers for the sign-in layer: signed cookies, the allow-list, and a few
 * small safety utilities. There are deliberately no Next.js imports in here so
 * the proxy, the route handlers and the tests can all share the exact same code.
 *
 * Sessions are stateless: the cookie holds a small JSON payload plus an
 * HMAC-SHA256 signature made with SESSION_SECRET. Nothing is stored server-side.
 */

export const SESSION_COOKIE = "dg_session";
export const OAUTH_TX_COOKIE = "dg_oauth_tx";
export const SESSION_MAX_AGE_S = 7 * 24 * 60 * 60; // 7 days
export const OAUTH_TX_MAX_AGE_S = 10 * 60; // a sign-in attempt must finish in 10 minutes
export const MIN_SECRET_LENGTH = 32;
/** The longest "where to go after sign-in" path we carry through the sign-in round trip (see sanitizeNext). */
export const MAX_NEXT_CHARS = 2500;

export type SessionData = { sub: string; email: string; name: string };
export type OAuthTxData = {
  state: string;
  verifier: string;
  mode: "login" | "connect";
  next: string;
};
type Stamped = { iat: number; exp: number };

/** Returns the secret only if it is long enough to be worth signing with. */
export function usableSecret(raw: string | undefined): string | null {
  return raw && raw.length >= MIN_SECRET_LENGTH ? raw : null;
}

// ---------- signed tokens ----------

/**
 * `kind` is mixed into the signature, so a token minted for one purpose (say the
 * short-lived OAuth handshake cookie) can never be replayed as another (a session).
 */
export type TokenKind = "session" | "oauth-tx" | "proposal" | "toolcall" | "claude-code" | "claude-access" | "claude-refresh";

function mac(kind: TokenKind, body: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`dg1.${kind}.`).update(body).digest();
}

/**
 * Some tokens carry real content (an approval link holds a whole email draft or a block of cells and
 * travels inside a URL), so their body is compressed. The signature is always checked BEFORE anything is
 * decompressed, so only data we signed ourselves is ever inflated, and the output size is capped anyway.
 */
const PACKED_KINDS: ReadonlySet<TokenKind> = new Set<TokenKind>(["proposal"]);
const MAX_INFLATED_BYTES = 1024 * 1024;

function pack(kind: TokenKind, json: string): string {
  const raw = Buffer.from(json, "utf8");
  return (PACKED_KINDS.has(kind) ? deflateRawSync(raw) : raw).toString("base64url");
}

function unpack(kind: TokenKind, body: string): string {
  const raw = Buffer.from(body, "base64url");
  return (PACKED_KINDS.has(kind) ? inflateRawSync(raw, { maxOutputLength: MAX_INFLATED_BYTES }) : raw).toString("utf8");
}

export function signToken<T extends object>(
  kind: TokenKind,
  data: T,
  secret: string,
  ttlSeconds: number,
  nowMs: number = Date.now()
): string {
  const iat = Math.floor(nowMs / 1000);
  const body = pack(kind, JSON.stringify({ ...data, iat, exp: iat + ttlSeconds }));
  return `${body}.${mac(kind, body, secret).toString("base64url")}`;
}

export function verifyToken<T extends object>(
  kind: TokenKind,
  token: string | undefined | null,
  secret: string,
  nowMs: number = Date.now()
): (T & Stamped) | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;

  const expected = mac(kind, body, secret);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(unpack(kind, body)) as T & Stamped;
    if (typeof data.exp !== "number" || data.exp <= Math.floor(nowMs / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

// ---------- allow-list ----------

export function parseAllowedEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isEmailAllowed(email: string, allowed: string[]): boolean {
  return allowed.includes(email.trim().toLowerCase());
}

/**
 * Validates a session cookie. The allow-list is re-checked on every call, so
 * removing someone from ALLOWED_EMAILS locks them out immediately instead of
 * after their cookie expires.
 */
export function readSession(
  token: string | undefined | null,
  secret: string | null,
  allowedEmails: string[],
  nowMs: number = Date.now()
): (SessionData & Stamped) | null {
  if (!secret) return null;
  const s = verifyToken<SessionData>("session", token, secret, nowMs);
  if (!s || typeof s.email !== "string" || typeof s.sub !== "string") return null;
  return isEmailAllowed(s.email, allowedEmails) ? s : null;
}

// ---------- OAuth handshake helpers ----------

export function newState(): string {
  return randomBytes(24).toString("base64url");
}

/** PKCE (RFC 7636): the verifier stays with us, only its SHA-256 goes to Google. */
export function newPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

// ---------- small safety utilities ----------

/** Constant-time string comparison that doesn't leak length either. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Only same-site relative paths may be used as a post-login destination, so the
 * `next` parameter can't be turned into an open redirect.
 */
export function sanitizeNext(next: string | null | undefined): string {
  if (!next || typeof next !== "string") return "/";
  // `next` rides inside the short-lived sign-in cookie, and browsers drop cookies over about 4 KB.
  if (next.length > MAX_NEXT_CHARS) return "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  if (/[\u0000-\u001f]/.test(next)) return "/";
  if (next === "/login" || next.startsWith("/login?") || next.startsWith("/api/auth")) return "/";
  return next;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
