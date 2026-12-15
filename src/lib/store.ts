import fs from "node:fs";
import path from "node:path";

/**
 * A tiny key-value store for the few things this app has to remember between requests:
 *
 *   - the Google connection (so "Connect Google" can save it itself instead of asking someone to paste a code),
 *   - the tracker sheet's ID,
 *   - which one-time approval links have already been used.
 *
 * Three places it can live, picked automatically:
 *
 *   upstash  A free Upstash Redis database (on Vercel: Storage > Upstash Redis). Shared by every server
 *            instance, so it is what a real deployment uses.
 *   file     A small file in `.data/` next to the code. Only for running on your own computer.
 *   memory   Forgotten when the server restarts or another instance handles the request. Used by tests, and as
 *            the last resort on a host with no storage (the Setup page says so, and nothing sensitive is saved).
 *
 * Deliberately no dependency: Upstash speaks plain HTTPS, so one `fetch` is enough.
 */

export type StoreKind = "upstash" | "file" | "memory";

export interface Store {
  readonly kind: StoreKind;
  get(key: string): Promise<string | null>;
  /** Saves a value. With `ttlSeconds` it disappears on its own afterwards. */
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  /** Saves only if nobody has saved this key yet. Returns false when it was already taken. */
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  del(key: string): Promise<void>;
}

/** A plain-words failure, safe to show to the owner. */
export class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreError";
  }
}

const PREFIX = "dg:";
const ttl = (seconds: number) => Math.max(1, Math.ceil(seconds));

// ---------- memory ----------

type Entry = { v: string; exp: number | null };

export function createMemoryStore(now: () => number = Date.now, map: Map<string, Entry> = new Map()): Store {
  const live = (key: string): Entry | undefined => {
    const e = map.get(key);
    if (e && e.exp !== null && e.exp <= now()) {
      map.delete(key);
      return undefined;
    }
    return e;
  };
  const expiry = (seconds?: number) => (seconds === undefined ? null : now() + ttl(seconds) * 1000);
  return {
    kind: "memory",
    async get(key) {
      return live(key)?.v ?? null;
    },
    async set(key, value, seconds) {
      map.set(key, { v: value, exp: expiry(seconds) });
    },
    async setIfAbsent(key, value, seconds) {
      if (live(key)) return false;
      map.set(key, { v: value, exp: expiry(seconds) });
      return true;
    },
    async del(key) {
      map.delete(key);
    },
  };
}

// ---------- file (local development) ----------

function dataDir(): string {
  return process.env.DG_DATA_DIR || path.join(process.cwd(), ".data");
}

export function createFileStore(now: () => number = Date.now, dir: string = dataDir()): Store {
  const file = path.join(dir, "store.json");

  function load(): Record<string, Entry> {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, Entry>) : {};
    } catch {
      return {}; // no file yet, or unreadable: start empty rather than crash the page
    }
  }
  function save(data: Record<string, Entry>) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      throw new StoreError("Couldn't save to the local .data folder. Check that the project folder is writable.");
    }
  }
  /** Drops expired entries as it reads, so the file never grows without bound. */
  function fresh(): Record<string, Entry> {
    const data = load();
    for (const [k, e] of Object.entries(data)) {
      if (!e || typeof e.v !== "string" || (e.exp !== null && e.exp <= now())) delete data[k];
    }
    return data;
  }
  const expiry = (seconds?: number) => (seconds === undefined ? null : now() + ttl(seconds) * 1000);

  // The read-modify-write below has no `await` in it, so within one server process two requests can't interleave.
  return {
    kind: "file",
    async get(key) {
      return fresh()[key]?.v ?? null;
    },
    async set(key, value, seconds) {
      const data = fresh();
      data[key] = { v: value, exp: expiry(seconds) };
      save(data);
    },
    async setIfAbsent(key, value, seconds) {
      const data = fresh();
      if (data[key]) return false;
      data[key] = { v: value, exp: expiry(seconds) };
      save(data);
      return true;
    },
    async del(key) {
      const data = fresh();
      if (key in data) {
        delete data[key];
        save(data);
      }
    },
  };
}

// ---------- Upstash Redis over HTTPS ----------

export function createUpstashStore(url: string, token: string, fetchImpl: typeof fetch = fetch): Store {
  const endpoint = url.replace(/\/+$/, "");

  async function command(args: (string | number)[]): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(args),
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      });
    } catch {
      throw new StoreError("Couldn't reach the storage service. Try again in a moment.");
    }
    let body: { result?: unknown; error?: string } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* not JSON: handled below */
    }
    if (!res.ok || body.error) {
      throw new StoreError(
        res.status === 401 || res.status === 403
          ? "The storage service refused the saved key. Check the storage settings."
          : "The storage service returned an error. Try again in a moment."
      );
    }
    return body.result ?? null;
  }

  return {
    kind: "upstash",
    async get(key) {
      const r = await command(["GET", PREFIX + key]);
      return typeof r === "string" ? r : null;
    },
    async set(key, value, seconds) {
      await command(seconds === undefined ? ["SET", PREFIX + key, value] : ["SET", PREFIX + key, value, "EX", ttl(seconds)]);
    },
    async setIfAbsent(key, value, seconds) {
      return (await command(["SET", PREFIX + key, value, "EX", ttl(seconds), "NX"])) === "OK";
    },
    async del(key) {
      await command(["DEL", PREFIX + key]);
    },
  };
}

// ---------- choosing ----------

type Registry = { __dgStore?: Store; __dgMemory?: Store; __dgStoreOverride?: Store | null };
const registry = globalThis as Registry;

function upstashCredentials(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

function chooseKind(): StoreKind {
  if (upstashCredentials()) return "upstash";
  // `DG_STORE=memory` is what the tests use. Hosted platforms have no writable, shared disk, so no file there.
  if (process.env.DG_STORE !== "memory" && !process.env.VERCEL && process.env.DG_STORE !== "none") return "file";
  return "memory";
}

export function getStore(): Store {
  if (registry.__dgStoreOverride) return registry.__dgStoreOverride;
  const kind = chooseKind();
  if (registry.__dgStore?.kind === kind && kind !== "upstash") return registry.__dgStore;
  if (kind === "upstash") {
    const c = upstashCredentials()!;
    // Cheap to rebuild, and rebuilding means a changed key takes effect without a restart.
    return (registry.__dgStore = createUpstashStore(c.url, c.token));
  }
  if (kind === "file") return (registry.__dgStore = createFileStore());
  return (registry.__dgMemory ??= createMemoryStore());
}

/** Tests only: use this store everywhere (or pass null to go back to the normal choice). */
export function setStoreForTests(store: Store | null): void {
  registry.__dgStoreOverride = store;
}

/** Can things saved here still be there after a restart or on the next request? Memory can't promise that. */
export function storeIsDurable(): boolean {
  return getStore().kind !== "memory";
}

export function storeSummary(): { kind: StoreKind; durable: boolean } {
  const kind = getStore().kind;
  return { kind, durable: kind !== "memory" };
}
