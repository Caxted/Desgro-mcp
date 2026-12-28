import { createHash, randomBytes } from "node:crypto";
import { appOrigin } from "@/lib/origin";
import { isEmailAllowed, parseAllowedEmails, safeEqual, signToken, usableSecret, verifyToken } from "@/lib/session";
import { getStore, storeIsDurable } from "@/lib/store";

/**
 * "Connect to Claude": lets the owner use this app from inside their own Claude account (claude.ai, the desktop and
 * the phone app), so the questions run on their Claude plan. Claude only accepts a standard OAuth sign-in for this
 * (authorization code + PKCE), and this file is that sign-in, cut down to what one owner needs:
 *
 *   - One owner, one connection. Connecting again replaces the connection before it.
 *   - Only Claude's own callback addresses are accepted, so a code can never be sent anywhere else. That is also why
 *     nothing about a client is stored: "registering" always gives the same public name.
 *   - A code works once, for two minutes. An access token lasts an hour. Refresh tokens change on every use, and using
 *     an old one again ends the connection. After 90 days the owner connects again.
 *   - Every request checks that the connection still exists, so Disconnect works at once.
 *   - What it opens is reading only (see buildServer's readOnly).
 */

export const CLIENT_ID = "claude";
export const SCOPE = "read";
/** Where Claude receives the answer. claude.com is there because Anthropic says the address may move to it. */
export const CALLBACKS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];

const CODE_TTL_S = 120;
export const ACCESS_TTL_S = 60 * 60;
export const REFRESH_TTL_S = 30 * 24 * 60 * 60;
export const CONNECTION_TTL_S = 90 * 24 * 60 * 60;
/** If an answer gets lost on the way, Claude asks again with the same refresh token. That soon, it isn't a thief. */
export const REFRESH_RETRY_S = 60;

const GRANT_KEY = "claude:grant";

export const issuer = (): string => appOrigin();
export const mcpUrl = (): string => `${appOrigin()}/api/mcp`;
const isOurs = (resource: string) => resource.replace(/\/$/, "") === mcpUrl();

type Grant = { id: string; at: number };
type Code = { jti: string; email: string; redirect: string; challenge: string };
type Access = { g: string; email: string; aud: string };
type Refresh = { jti: string; g: string; email: string };

const secretNow = () => usableSecret(process.env.SESSION_SECRET);
const mayUse = (email: string) => isEmailAllowed(email, parseAllowedEmails(process.env.ALLOWED_EMAILS));
const newId = () => randomBytes(24).toString("base64url");

// ---------- what Claude reads first ----------

export const resourceMetadata = () => ({
  resource: mcpUrl(),
  authorization_servers: [issuer()],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_name: "DesGro Daily",
});

export const serverMetadata = () => ({
  issuer: issuer(),
  authorization_endpoint: `${issuer()}/connect-claude`,
  token_endpoint: `${issuer()}/api/oauth/token`,
  registration_endpoint: `${issuer()}/api/oauth/register`,
  scopes_supported: [SCOPE, "offline_access"],
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true,
});

/** Goes with every 401 from /api/mcp: it is how Claude finds out where to sign in. */
export const signInHeader = (): string =>
  `Bearer resource_metadata="${issuer()}/.well-known/oauth-protected-resource/api/mcp", scope="${SCOPE}"`;

export type Answer = { status: number; body: Record<string, unknown> };
const no = (error: string, error_description: string, status = 400): Answer => ({ status, body: { error, error_description } });

/** Claude introduces itself. Anything that wants its answers sent somewhere else is turned away. Nothing is stored. */
export function register(body: unknown): Answer {
  const uris = body && typeof body === "object" ? (body as { redirect_uris?: unknown }).redirect_uris : null;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((u) => typeof u === "string" && CALLBACKS.includes(u))) {
    return no("invalid_redirect_uri", "Only Claude can connect here.");
  }
  return {
    status: 201,
    body: {
      client_id: CLIENT_ID,
      client_name: "Claude",
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPE,
    },
  };
}

// ---------- the owner says yes or no ----------

export type AuthorizeRequest = { redirect: string; challenge: string; state: string };

export const AUTHORIZE_FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource"] as const;

/** Checks what came in the address. Null means it isn't a request from Claude for this site, and nobody is sent anywhere. */
export function readAuthorizeRequest(get: (name: string) => unknown): AuthorizeRequest | null {
  const text = (name: string): string | null => {
    const v = get(name);
    if (v === undefined || v === null || v === "") return "";
    return typeof v === "string" && v.length <= 1500 ? v : null; // a repeated or huge value is refused
  };
  const [client, redirect, type, challenge, method, state, resource] = AUTHORIZE_FIELDS.map(text);
  if (client !== CLIENT_ID || type !== "code" || method !== "S256") return null;
  if (!redirect || !CALLBACKS.includes(redirect)) return null;
  if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return null;
  if (state === null || resource === null || (resource && !isOurs(resource))) return null;
  return { redirect, challenge, state };
}

function backToClaude(r: AuthorizeRequest, extra: Record<string, string>): string {
  const url = new URL(r.redirect);
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  if (r.state) url.searchParams.set("state", r.state);
  url.searchParams.set("iss", issuer());
  return url.toString();
}

export const refusedUrl = (r: AuthorizeRequest): string => backToClaude(r, { error: "access_denied" });

/** Only call this for the signed-in owner, after they pressed Allow. */
export function allowedUrl(r: AuthorizeRequest, email: string, now: number = Date.now()): string {
  const secret = secretNow();
  if (!secret || !storeIsDurable()) throw new Error("There is nowhere safe to keep the Claude connection on this server yet.");
  const code: Code = { jti: newId(), email, redirect: r.redirect, challenge: r.challenge };
  return backToClaude(r, { code: signToken("claude-code", code, secret, CODE_TTL_S, now) });
}

// ---------- the connection ----------

async function readGrant(now: number): Promise<Grant | null> {
  const raw = await getStore().get(GRANT_KEY); // never cached: Disconnect has to work at once
  if (!raw) return null;
  try {
    const g = JSON.parse(raw) as Partial<Grant>;
    if (typeof g.id !== "string" || typeof g.at !== "number" || g.at + CONNECTION_TTL_S * 1000 <= now) return null;
    return { id: g.id, at: g.at };
  } catch {
    return null;
  }
}

export async function claudeConnection(now: number = Date.now()): Promise<{ since: string; until: string } | null> {
  const g = await readGrant(now).catch(() => null);
  return g && { since: new Date(g.at).toISOString(), until: new Date(g.at + CONNECTION_TTL_S * 1000).toISOString() };
}

export async function disconnectClaude(): Promise<void> {
  await getStore().del(GRANT_KEY);
}

/** May this token read? Throws if storage can't be reached, so the caller can keep everyone out. */
export async function checkAccess(token: string, now: number = Date.now()): Promise<boolean> {
  const secret = secretNow();
  const t = secret ? verifyToken<Access>("claude-access", token, secret, now) : null;
  if (!t || t.aud !== mcpUrl() || !mayUse(t.email)) return false;
  return (await readGrant(now))?.id === t.g;
}

// ---------- the token endpoint ----------

function tokens(grant: Grant, email: string, secret: string, now: number): Answer {
  const left = Math.floor((grant.at + CONNECTION_TTL_S * 1000 - now) / 1000);
  const access: Access = { g: grant.id, email, aud: mcpUrl() };
  const refresh: Refresh = { jti: newId(), g: grant.id, email };
  return {
    status: 200,
    body: {
      access_token: signToken("claude-access", access, secret, Math.min(ACCESS_TTL_S, left), now),
      token_type: "Bearer",
      expires_in: Math.min(ACCESS_TTL_S, left),
      refresh_token: signToken("claude-refresh", refresh, secret, Math.min(REFRESH_TTL_S, left), now),
      scope: SCOPE,
    },
  };
}

/** Swaps a code, or a refresh token, for new tokens. Throws only if storage can't be reached. */
export async function exchange(form: URLSearchParams, now: number = Date.now()): Promise<Answer> {
  const secret = secretNow();
  if (!secret || !storeIsDurable()) return no("server_error", "This site can't keep a connection yet.", 503);
  if (form.get("client_id") !== CLIENT_ID) return no("invalid_client", "Only Claude can connect here.", 401);
  const resource = form.get("resource");
  if (resource && !isOurs(resource)) return no("invalid_target", "That isn't this site's address.");

  switch (form.get("grant_type")) {
    case "authorization_code":
      return fromCode(form, secret, now);
    case "refresh_token":
      return fromRefresh(form, secret, now);
    default:
      return no("unsupported_grant_type", "Use authorization_code or refresh_token.");
  }
}

async function fromCode(form: URLSearchParams, secret: string, now: number): Promise<Answer> {
  const bad = no("invalid_grant", "That code isn't valid any more. Connect again.");
  const code = verifyToken<Code>("claude-code", form.get("code"), secret, now);
  if (!code || !mayUse(code.email) || form.get("redirect_uri") !== code.redirect) return bad;
  const verifier = form.get("code_verifier") ?? "";
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return bad;
  if (!safeEqual(createHash("sha256").update(verifier).digest("base64url"), code.challenge)) return bad;
  if (!(await getStore().setIfAbsent(`claude:code:${code.jti}`, "1", CODE_TTL_S * 2))) return bad;

  const grant: Grant = { id: newId(), at: now };
  await getStore().set(GRANT_KEY, JSON.stringify(grant), CONNECTION_TTL_S);
  return tokens(grant, code.email, secret, now);
}

async function fromRefresh(form: URLSearchParams, secret: string, now: number): Promise<Answer> {
  const bad = no("invalid_grant", "This connection has ended. Connect again.");
  const old = verifyToken<Refresh>("claude-refresh", form.get("refresh_token"), secret, now);
  if (!old || !mayUse(old.email)) return bad;
  const grant = await readGrant(now);
  if (!grant || grant.id !== old.g) return bad;

  const used = `claude:refresh:${old.jti}`;
  if (!(await getStore().setIfAbsent(used, String(now), REFRESH_TTL_S))) {
    const first = Number(await getStore().get(used));
    if (!(now - first <= REFRESH_RETRY_S * 1000)) {
      await disconnectClaude(); // two holders of one token: one of them isn't Claude
      console.warn("[claude] An old refresh token was used again, so the connection was ended.");
      return bad;
    }
  }
  return tokens(grant, old.email, secret, now);
}
