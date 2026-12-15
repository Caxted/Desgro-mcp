import { createHmac, randomBytes } from "node:crypto";
import { openSecret, sealSecret } from "@/lib/secrets";
import { getStore, storeIsDurable } from "@/lib/store";
import { safeEqual, usableSecret } from "@/lib/session";

/**
 * The things the owner sets up by clicking, not by editing files:
 *   - the Google connection (a refresh token), saved by "Connect Google",
 *   - the tracker spreadsheet's ID, saved by "Create the tracker sheet",
 *   - the assistant's Anthropic key, pasted into Setup (step 3) and kept sealed like the Google token,
 *   - the connection key for other AI apps (Claude Code and friends), created in Setup and kept only as a fingerprint.
 *
 * Where each one is read from: what was saved by clicking comes first; the older environment variables
 * (GOOGLE_REFRESH_TOKEN, GOOGLE_SHEET_ID, ANTHROPIC_API_KEY, MCP_API_KEY) still work as a fallback, so existing setups keep working.
 *
 * No `server-only` import: the MCP server uses this too.
 */

const TOKEN_KEY = "google:refresh_token";
const SHEET_KEY = "tracker:sheet_id";
const ANTHROPIC_KEY = "anthropic:api_key";
const MCP_KEY = "mcp:connection_key";

// A short in-process cache, so a page that makes a dozen Google calls doesn't make a dozen storage calls.
const CACHE_MS = 15_000;
type Registry = { __dgSettings?: Map<string, { at: number; value: string | null }> };
const cache = ((globalThis as Registry).__dgSettings ??= new Map());

async function cached(key: string, load: () => Promise<string | null>): Promise<string | null> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function forgetSettingsCache(): void {
  cache.clear();
}

function secret(): string | null {
  return usableSecret(process.env.SESSION_SECRET);
}

/** Can "Connect Google" save the connection by itself here? (Needs storage that lasts, and SESSION_SECRET.) */
export function canSaveConnection(): boolean {
  return storeIsDurable() && secret() !== null;
}

// ---------- Google connection ----------

/** Saved value first, then the environment variable. If storage is down the variable still works; with neither, say so. */
async function savedOrEnv(key: string, load: () => Promise<string | null>, envValue: string | undefined): Promise<string | null> {
  let stored: string | null = null;
  let failure: unknown = null;
  try {
    stored = await cached(key, load);
  } catch (e) {
    failure = e;
  }
  const value = stored ?? (envValue || null);
  if (value === null && failure) throw failure;
  return value;
}

export function getRefreshToken(): Promise<string | null> {
  return savedOrEnv(
    TOKEN_KEY,
    async () => {
      const key = secret();
      if (!key) return null;
      const sealed = await getStore().get(TOKEN_KEY);
      return sealed ? openSecret(sealed, key) : null; // null if SESSION_SECRET changed: falls back to the env var
    },
    process.env.GOOGLE_REFRESH_TOKEN
  );
}

export async function saveRefreshToken(token: string): Promise<void> {
  const key = secret();
  if (!key || !storeIsDurable()) throw new Error("There is nowhere safe to save the Google connection on this server yet.");
  await getStore().set(TOKEN_KEY, sealSecret(token, key));
  forgetSettingsCache();
}

// ---------- Tracker sheet ----------

export function getTrackerSheetId(): Promise<string | null> {
  return savedOrEnv(SHEET_KEY, () => getStore().get(SHEET_KEY), process.env.GOOGLE_SHEET_ID);
}

export async function saveTrackerSheetId(id: string): Promise<void> {
  if (!storeIsDurable()) throw new Error("There is nowhere safe to save the sheet on this server yet.");
  await getStore().set(SHEET_KEY, id);
  forgetSettingsCache();
}

// ---------- Assistant key (Anthropic) ----------

async function loadSavedAnthropicKey(): Promise<string | null> {
  const key = secret();
  if (!key) return null;
  const sealed = await getStore().get(ANTHROPIC_KEY);
  return sealed ? openSecret(sealed, key) : null; // null if SESSION_SECRET changed: the owner pastes the key again
}

/** The key the assistant uses: the one pasted into Setup, else the ANTHROPIC_API_KEY variable. */
export function getAnthropicKey(): Promise<string | null> {
  return savedOrEnv(ANTHROPIC_KEY, loadSavedAnthropicKey, process.env.ANTHROPIC_API_KEY?.trim());
}

export async function saveAnthropicKey(apiKey: string): Promise<void> {
  const key = secret();
  if (!key || !storeIsDurable()) throw new Error("There is nowhere safe to save the assistant key on this server yet.");
  await getStore().set(ANTHROPIC_KEY, sealSecret(apiKey, key));
  forgetSettingsCache();
}

/** Forgets the key that was pasted into Setup. A key set by the ANTHROPIC_API_KEY variable is not touched. */
export async function removeAnthropicKey(): Promise<void> {
  await getStore().del(ANTHROPIC_KEY);
  forgetSettingsCache();
}

/** Only the last four characters of a key are ever shown, and only as a reminder of which key is in use. */
export const keyHint = (apiKey: string): string => `…${apiKey.slice(-4)}`;

export type AnthropicKeyInfo = { source: "saved" | "env"; hint: string } | null;

/** Which key is in use (never the key itself): the one saved from Setup, or the one from the environment. */
export async function anthropicKeyInfo(): Promise<AnthropicKeyInfo> {
  const saved = await cached(ANTHROPIC_KEY, loadSavedAnthropicKey).catch(() => null);
  if (saved) return { source: "saved", hint: keyHint(saved) };
  const fromEnv = process.env.ANTHROPIC_API_KEY?.trim();
  return fromEnv ? { source: "env", hint: keyHint(fromEnv) } : null;
}

// ---------- Connection key for other AI apps (the MCP endpoint) ----------

/**
 * Only a fingerprint of the key is kept (an HMAC with SESSION_SECRET), never the key. So the key is shown once,
 * when it is made, and a look at the storage dashboard can't reveal it.
 */
const fingerprint = (token: string, secretValue: string): string =>
  createHmac("sha256", secretValue).update(`desgro-mcp/connection-key\n${token}`).digest("hex");

/** A fresh key: 256 random bits, with a prefix so people recognise what it is when they find it in a password manager. */
export const newMcpKey = (): string => `dgmcp_${randomBytes(32).toString("base64url")}`;

/** Saves a new connection key's fingerprint. The key it replaces stops working at once. */
export async function saveMcpKey(token: string): Promise<{ createdAt: string }> {
  const key = secret();
  if (!key || !storeIsDurable()) throw new Error("There is nowhere safe to save the connection key on this server yet.");
  const createdAt = new Date().toISOString();
  await getStore().set(MCP_KEY, JSON.stringify({ h: fingerprint(token, key), at: createdAt }));
  return { createdAt };
}

/** Forgets the key made in Setup. A key set by the MCP_API_KEY variable is not touched (it works again if it is set). */
export async function removeMcpKey(): Promise<void> {
  await getStore().del(MCP_KEY);
}

type SavedMcpKey = { h: string; at: string };

async function readSavedMcpKey(): Promise<SavedMcpKey | null> {
  // Read straight from storage, never from the short cache: a key that was just replaced must stop working at once.
  const raw = await getStore().get(MCP_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedMcpKey>;
    return typeof parsed.h === "string" && typeof parsed.at === "string" ? { h: parsed.h, at: parsed.at } : null;
  } catch {
    return null;
  }
}

export type McpKeyInfo = { source: "saved"; createdAt: string } | { source: "env" } | null;

/** Which connection key is in play (never the key): one made in Setup, one from the environment, or none. */
export async function mcpKeyInfo(): Promise<McpKeyInfo> {
  const saved = await readSavedMcpKey().catch(() => null);
  if (saved) return { source: "saved", createdAt: saved.at };
  return process.env.MCP_API_KEY?.trim() ? { source: "env" } : null;
}

/**
 * Is this the right connection key?
 *   ok     yes
 *   bad    no (also when nothing was sent)
 *   off    no key exists anywhere, so connecting from other apps isn't switched on
 *   error  the place keys are kept couldn't be reached, so nothing is let in
 * A key made in Setup is the only one that counts once it exists: that is what lets the owner lock out an old,
 * leaked or forgotten key. With none made, the MCP_API_KEY variable works, as it always has.
 */
export async function checkMcpToken(token: string): Promise<"ok" | "bad" | "off" | "error"> {
  let saved: SavedMcpKey | null;
  try {
    saved = await readSavedMcpKey();
  } catch {
    return "error";
  }
  if (saved) {
    const key = secret();
    if (!key || !token) return "bad"; // can't check: keep everyone out (the owner makes a new key in Setup)
    return safeEqual(fingerprint(token, key), saved.h) ? "ok" : "bad";
  }
  const fromEnv = process.env.MCP_API_KEY?.trim();
  if (!fromEnv) return "off";
  return token && safeEqual(token, fromEnv) ? "ok" : "bad";
}

/** What people see when the tracker sheet hasn't been created yet. Wording is matched in problems.ts. */
export const TRACKER_NOT_SET_MESSAGE =
  "The tracker sheet isn't set up yet. Open Setup and press \"Create the tracker sheet\".";

export const trackerConfigured = async (): Promise<boolean> => Boolean(await getTrackerSheetId().catch(() => null));
