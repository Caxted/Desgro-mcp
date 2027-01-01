import { google } from "googleapis";
import { CONNECT_SCOPES, groupStatus, type GroupStatus } from "@/lib/scopes";
import { getRefreshToken } from "@/lib/settings";

/**
 * Two separate Google relationships live in this app:
 *
 *  1. SIGN-IN (see src/lib/auth.ts): proves *who is using the dashboard*. Asks
 *     only for name + email. Never touches Sheets, Calendar or Gmail.
 *
 *  2. API ACCESS (this file): one saved refresh token for the OWNER's Google
 *     account (see src/lib/settings.ts). Every Sheets / Calendar / Gmail call,
 *     whether it comes from the dashboard or from Claude over MCP, runs as the
 *     owner using that token. It's obtained once via /setup -> "Connect Google".
 */

/** Everything "Connect Google" asks for. Defined per-feature in src/lib/scopes.ts. */
export const SCOPES = CONNECT_SCOPES;

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export function getOAuthClient() {
  return new google.auth.OAuth2(
    requireEnv("GOOGLE_CLIENT_ID"),
    requireEnv("GOOGLE_CLIENT_SECRET"),
    requireEnv("GOOGLE_REDIRECT_URI")
  );
}

/** What people see when nothing is connected. Wording is matched in google-errors.ts. */
export const NOT_CONNECTED_MESSAGE =
  "Google is not connected yet. Open Setup and press \"Connect Google\".";

/**
 * An OAuth client that finds its refresh token by itself: saved settings first, then the
 * GOOGLE_REFRESH_TOKEN variable. It checks again every half minute, so pressing "Connect Google" on one
 * server takes effect on the others without a restart. Everything that calls Google goes through
 * getRequestMetadataAsync, so loading the token there keeps every call site (sheetsClient() and friends) synchronous.
 */
const RECHECK_MS = 30_000;

class SavedTokenClient extends google.auth.OAuth2 {
  private loadedToken: string | null = null;
  private checkedAt = 0;

  async ensureRefreshToken(): Promise<void> {
    if (this.loadedToken && Date.now() - this.checkedAt < RECHECK_MS) return;
    let token: string | null = null;
    try {
      token = await getRefreshToken();
    } catch (e) {
      if (!this.loadedToken) throw e; // storage hiccup: keep working with the token we already have
    }
    token ??= this.loadedToken;
    if (!token) throw new Error(NOT_CONNECTED_MESSAGE);
    if (token !== this.loadedToken) {
      this.setCredentials({ refresh_token: token });
      this.loadedToken = token;
    }
    this.checkedAt = Date.now();
  }

  protected async getRequestMetadataAsync(url?: string | URL | null) {
    await this.ensureRefreshToken();
    return super.getRequestMetadataAsync(url);
  }
}

// One shared client, so its access token is reused until it expires. Building a
// fresh client per call meant every single API call did its own token refresh,
// which gets noisy once a page fans out into a dozen Gmail requests.
let cached: SavedTokenClient | null = null;

/** Drops the shared client and the status cache, so the next call picks up a freshly saved connection. */
export function forgetGoogleConnection(): void {
  cached = null;
  statusCache = null;
}

/**
 * Returns an OAuth2 client authenticated as the owner. The refresh token is looked up when the first
 * request is made; if nothing is connected yet, that request fails with NOT_CONNECTED_MESSAGE.
 */
export function getAuthedClient(): SavedTokenClient {
  cached ??= new SavedTokenClient(
    requireEnv("GOOGLE_CLIENT_ID"),
    requireEnv("GOOGLE_CLIENT_SECRET"),
    requireEnv("GOOGLE_REDIRECT_URI")
  );
  return cached;
}

export function sheetsClient() {
  return google.sheets({ version: "v4", auth: getAuthedClient() });
}

/** Only for the list of sheets: the permission shows names and dates, never what is in a file. */
export function driveClient() {
  return google.drive({ version: "v3", auth: getAuthedClient() });
}

export function calendarClient() {
  return google.calendar({ version: "v3", auth: getAuthedClient() });
}

export function gmailClient() {
  return google.gmail({ version: "v1", auth: getAuthedClient() });
}

export function meetClient() {
  return google.meet({ version: "v2", auth: getAuthedClient() });
}

// ---------- connection status ----------

export type ConnectionStatus =
  | { state: "connected"; groups: GroupStatus[] }
  | { state: "not_configured"; message: string }
  | { state: "expired"; message: string }
  | { state: "error"; message: string };

let statusCache: { at: number; value: ConnectionStatus } | null = null;
const STATUS_TTL_MS = 60_000;

/**
 * Asks Google which permissions the stored refresh token actually has, so the UI
 * can say "Gmail: not connected yet" instead of failing later with a raw 403.
 * Cached for a minute; failures are never cached, so reconnecting shows up at once.
 */
export async function getConnectionStatus(): Promise<ConnectionStatus> {
  if (statusCache && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.value;

  try {
    if (!(await getRefreshToken())) {
      return { state: "not_configured", message: "No Google account is connected yet." };
    }
    const client = getAuthedClient();
    await client.ensureRefreshToken(); // getAccessToken() below doesn't go through the request path that loads it
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Google returned no access token");
    const info = await client.getTokenInfo(token);
    const value: ConnectionStatus = { state: "connected", groups: groupStatus(info.scopes ?? []) };
    statusCache = { at: Date.now(), value };
    return value;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/invalid_grant/i.test(message)) {
      return {
        state: "expired",
        message: "The saved Google connection expired or was revoked. Reconnect to get a fresh token.",
      };
    }
    return { state: "error", message: message.slice(0, 300) };
  }
}
