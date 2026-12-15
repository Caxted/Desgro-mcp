import { openSecret, sealSecret } from "@/lib/secrets";
import { getStore, storeIsDurable } from "@/lib/store";
import { usableSecret } from "@/lib/session";

/**
 * The two things the owner sets up by clicking, not by editing files:
 *   - the Google connection (a refresh token), saved by "Connect Google",
 *   - the tracker spreadsheet's ID, saved by "Create the tracker sheet".
 *
 * Where each one is read from: what was saved by clicking comes first; the older environment variables
 * (GOOGLE_REFRESH_TOKEN, GOOGLE_SHEET_ID) still work as a fallback, so existing setups keep working.
 *
 * No `server-only` import: the MCP server uses this too.
 */

const TOKEN_KEY = "google:refresh_token";
const SHEET_KEY = "tracker:sheet_id";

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

/** What people see when the tracker sheet hasn't been created yet. Wording is matched in problems.ts. */
export const TRACKER_NOT_SET_MESSAGE =
  "The tracker sheet isn't set up yet. Open Setup and press \"Create the tracker sheet\".";

export const trackerConfigured = async (): Promise<boolean> => Boolean(await getTrackerSheetId().catch(() => null));
