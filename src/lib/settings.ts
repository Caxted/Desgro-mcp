import { createHmac, randomBytes } from "node:crypto";
import { isProvider, type Provider } from "@/lib/ai/providers";
import { openSecret, sealSecret } from "@/lib/secrets";
import { getStore, storeIsDurable } from "@/lib/store";
import { safeEqual, usableSecret } from "@/lib/session";
import { cleanWords, type CategoryWords } from "@/lib/tally/categories";
import { clearPushed } from "@/lib/tally/push";
import type { TallyConnection } from "@/lib/tally/types";

/**
 * The things the owner sets up by clicking, not by editing files:
 *   - the Google connection (a refresh token), saved by "Connect Google",
 *   - the tracker spreadsheet's ID, saved by "Create the tracker sheet",
 *   - the assistant's Anthropic key, pasted into Setup (step 4) and kept sealed like the Google token,
 *   - which AI service the assistant uses, the OpenAI or Gemini key for it, and the Sarvam key (translation and voice),
 *   - the connection key for other AI apps (Claude Code and friends), created in Setup and kept only as a fingerprint,
 *   - the Tally connection (the company's accounts): its address, the gateway key if there is one, and which companies to read.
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
const TALLY_KEY = "tally:connection";
const PUSH_KEY = "tally:push:key";
const PUSH_WORDS = "tally:push:words";
const PUSH_PROBLEM = "tally:push:problem";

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

// ---------- Other keys: OpenAI, Gemini, Sarvam ----------

export type ServiceName = "openai" | "gemini" | "sarvam";

const SERVICE_ENV: Record<ServiceName, string> = { openai: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY", sarvam: "SARVAM_API_KEY" };
const serviceSlot = (service: ServiceName) => `${service}:api_key`;

async function loadSavedServiceKey(service: ServiceName): Promise<string | null> {
  const key = secret();
  if (!key) return null;
  const sealed = await getStore().get(serviceSlot(service));
  return sealed ? openSecret(sealed, key) : null;
}

/** The key pasted into Setup, else the environment variable. */
export function getServiceKey(service: ServiceName): Promise<string | null> {
  return savedOrEnv(serviceSlot(service), () => loadSavedServiceKey(service), process.env[SERVICE_ENV[service]]?.trim());
}

export async function saveServiceKey(service: ServiceName, apiKey: string): Promise<void> {
  const key = secret();
  if (!key || !storeIsDurable()) throw new Error("There is nowhere safe to save the key on this server yet.");
  await getStore().set(serviceSlot(service), sealSecret(apiKey, key));
  forgetSettingsCache();
}

export async function removeServiceKey(service: ServiceName): Promise<void> {
  await getStore().del(serviceSlot(service));
  forgetSettingsCache();
}

export async function serviceKeyInfo(service: ServiceName): Promise<AnthropicKeyInfo> {
  const saved = await cached(serviceSlot(service), () => loadSavedServiceKey(service)).catch(() => null);
  if (saved) return { source: "saved", hint: keyHint(saved) };
  const fromEnv = process.env[SERVICE_ENV[service]]?.trim();
  return fromEnv ? { source: "env", hint: keyHint(fromEnv) } : null;
}

// ---------- Which AI the assistant uses ----------

const PROVIDER_SLOT = "assistant:provider";
const modelSlot = (provider: Provider) => `assistant:model:${provider}`;

/** Claude unless the owner chose otherwise (also when the storage can't be read). */
export async function getProvider(): Promise<Provider> {
  const saved = await cached(PROVIDER_SLOT, () => getStore().get(PROVIDER_SLOT)).catch(() => null);
  return isProvider(saved) ? saved : "anthropic";
}

export async function saveProvider(provider: Provider): Promise<void> {
  if (!storeIsDurable()) throw new Error("There is nowhere safe to save the choice on this server yet.");
  await getStore().set(PROVIDER_SLOT, provider);
  forgetSettingsCache();
}

export function getSavedModel(provider: Provider): Promise<string | null> {
  return cached(modelSlot(provider), () => getStore().get(modelSlot(provider))).catch(() => null);
}

export async function saveModel(provider: Provider, model: string): Promise<void> {
  await getStore().set(modelSlot(provider), model);
  forgetSettingsCache();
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

// ---------- Tally (the accounts) ----------

/**
 * How to reach Tally: its address, the key for the gateway in front of it (if there is one), the sign setting and
 * which companies to read. All of it is kept in one sealed value, because the address of a client's accounts
 * server is not something to leave readable in a storage dashboard.
 */
function readTallyConnection(json: string | null): TallyConnection | null {
  if (!json) return null;
  try {
    const p = JSON.parse(json) as Partial<TallyConnection>;
    if (typeof p.url !== "string" || !p.url || !Array.isArray(p.companies)) return null;
    return {
      url: p.url,
      key: typeof p.key === "string" && p.key ? p.key : null,
      keyHeader: typeof p.keyHeader === "string" && p.keyHeader ? p.keyHeader : "Authorization",
      debitIsNegative: p.debitIsNegative !== false,
      companies: p.companies.filter((c): c is string => typeof c === "string" && c.trim() !== ""),
      ...(p.categories ? { categories: cleanWords(p.categories) } : {}),
    };
  } catch {
    return null;
  }
}

async function loadSavedTally(): Promise<string | null> {
  const key = secret();
  if (!key) return null;
  const sealed = await getStore().get(TALLY_KEY);
  return sealed ? openSecret(sealed, key) : null; // null if SESSION_SECRET changed: the owner connects Tally again
}

/** The same thing from the environment (TALLY_URL, TALLY_API_KEY, TALLY_COMPANIES...), for trying it out on your own computer. */
function tallyFromEnv(): string | undefined {
  const url = process.env.TALLY_URL?.trim();
  if (!url) return undefined;
  return JSON.stringify({
    url,
    key: process.env.TALLY_API_KEY?.trim() || null,
    keyHeader: process.env.TALLY_KEY_HEADER?.trim() || "Authorization",
    debitIsNegative: process.env.TALLY_DEBIT_IS_POSITIVE !== "1",
    companies: (process.env.TALLY_COMPANIES ?? "").split(",").map((c) => c.trim()).filter(Boolean),
  });
}

/** The Tally connection saved from Setup, else the TALLY_* variables, else null (Tally isn't connected). */
export async function getTallyConnection(): Promise<TallyConnection | null> {
  return readTallyConnection(await savedOrEnv(TALLY_KEY, loadSavedTally, tallyFromEnv()));
}

export async function saveTallyConnection(conn: TallyConnection): Promise<void> {
  const key = secret();
  if (!key || !storeIsDurable()) throw new Error("There is nowhere safe to save the Tally connection on this server yet.");
  await getStore().set(TALLY_KEY, sealSecret(JSON.stringify(conn), key));
  forgetSettingsCache();
}

/** Forgets the connection saved in Setup. One set by the TALLY_* variables is not touched. */
export async function removeTallyConnection(): Promise<void> {
  await getStore().del(TALLY_KEY);
  forgetSettingsCache();
}

export type TallyInfo = {
  source: "saved" | "env";
  host: string;
  hasKey: boolean;
  keyHint: string | null;
  keyHeader: string;
  debitIsNegative: boolean;
  companies: string[];
  /** The words that sort stock, sales and purchases into vehicles, spares and service (the defaults unless changed in Setup). */
  categories: CategoryWords;
};

/** What Setup shows about the connection: never the key, only the end of it, and the address without any path. */
export async function tallyInfo(): Promise<TallyInfo | null> {
  const saved = readTallyConnection(await cached(TALLY_KEY, loadSavedTally).catch(() => null));
  const conn = saved ?? readTallyConnection(tallyFromEnv() ?? null);
  if (!conn) return null;
  let host = conn.url;
  try {
    host = new URL(conn.url).host;
  } catch {
    /* show it as typed */
  }
  return {
    source: saved ? "saved" : "env",
    host,
    hasKey: conn.key !== null,
    keyHint: conn.key ? keyHint(conn.key) : null,
    keyHeader: conn.keyHeader,
    debitIsNegative: conn.debitIsNegative,
    companies: conn.companies,
    categories: cleanWords(conn.categories),
  };
}

// ---------- Tally sending to this site (the add-on inside Tally) ----------

/**
 * A key of its own, because it lives inside a file on a hosting company's computer. All it can do is deliver figures:
 * it can't read anything back, and it is not the MCP connection key. Like that one, only a fingerprint is kept.
 */
const pushFingerprint = (token: string, secretValue: string): string =>
  createHmac("sha256", secretValue).update(`desgro-mcp/tally-push-key\n${token}`).digest("hex");

export const newPushKey = (): string => `dgtally_${randomBytes(32).toString("base64url")}`;

/** Saves a new sending key. The one it replaces stops working at once. */
export async function savePushKey(token: string): Promise<void> {
  const key = secret();
  if (!key || !storeIsDurable()) throw new Error("There is nowhere safe to save the Tally key on this server yet.");
  await getStore().set(PUSH_KEY, JSON.stringify({ h: pushFingerprint(token, key), at: new Date().toISOString() }));
}

async function readPushKey(): Promise<SavedMcpKey | null> {
  const raw = await getStore().get(PUSH_KEY); // never cached: a replaced key must stop working at once
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<SavedMcpKey>;
    return typeof p.h === "string" && typeof p.at === "string" ? { h: p.h, at: p.at } : null;
  } catch {
    return null;
  }
}

/** Same answers as checkMcpToken. */
export async function checkPushToken(token: string): Promise<"ok" | "bad" | "off" | "error"> {
  let saved: SavedMcpKey | null;
  try {
    saved = await readPushKey();
  } catch {
    return "error";
  }
  if (!saved) return "off";
  const key = secret();
  return key && token && safeEqual(pushFingerprint(token, key), saved.h) ? "ok" : "bad";
}

export async function pushKeyInfo(): Promise<{ createdAt: string } | null> {
  const saved = await readPushKey().catch(() => null);
  return saved ? { createdAt: saved.at } : null;
}

/** Switches sending off and forgets everything Tally sent. The key goes first, so nothing new can arrive in between. */
export async function removePush(): Promise<void> {
  await getStore().del(PUSH_KEY);
  await clearPushed();
  await getStore().del(PUSH_WORDS);
  await getStore().del(PUSH_PROBLEM);
}

export async function getPushWords(): Promise<CategoryWords> {
  const raw = await getStore().get(PUSH_WORDS).catch(() => null);
  try {
    return cleanWords(raw ? JSON.parse(raw) : undefined);
  } catch {
    return cleanWords(undefined);
  }
}

export async function savePushWords(words: unknown): Promise<void> {
  await getStore().set(PUSH_WORDS, JSON.stringify(cleanWords(words)));
}

export type PushProblem = { at: string; message: string };

/** The last delivery that was turned away, kept for a day: Tally itself has no good place to show the reason. */
export async function notePushProblem(message: string): Promise<void> {
  const note: PushProblem = { at: new Date().toISOString(), message };
  await getStore().set(PUSH_PROBLEM, JSON.stringify(note), 24 * 60 * 60).catch(() => {});
}

export async function pushProblem(): Promise<PushProblem | null> {
  const raw = await getStore().get(PUSH_PROBLEM).catch(() => null);
  try {
    return raw ? (JSON.parse(raw) as PushProblem) : null;
  } catch {
    return null;
  }
}

/** What people see when the tracker sheet hasn't been created yet. Wording is matched in problems.ts. */
export const TRACKER_NOT_SET_MESSAGE =
  "The tracker sheet isn't set up yet. Open Setup and press \"Create the tracker sheet\".";

export const trackerConfigured = async (): Promise<boolean> => Boolean(await getTrackerSheetId().catch(() => null));
