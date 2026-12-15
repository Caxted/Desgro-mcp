// Storage (memory, file, Upstash over HTTP), encrypted secrets, saved settings, and the Google client that reads them.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  StoreError,
  createFileStore,
  createMemoryStore,
  createUpstashStore,
  getStore,
  setStoreForTests,
  storeIsDurable,
} from "../src/lib/store.ts";
import { openSecret, sealSecret } from "../src/lib/secrets.ts";
import {
  canSaveConnection,
  forgetSettingsCache,
  getRefreshToken,
  getTrackerSheetId,
  saveRefreshToken,
  saveTrackerSheetId,
  trackerConfigured,
} from "../src/lib/settings.ts";
import { NOT_CONNECTED_MESSAGE, forgetGoogleConnection, getAuthedClient } from "../src/lib/google.ts";

const SECRET = "k".repeat(40);
const TOKEN = "1//refresh-token-value-0123456789";

const tmpDirs = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dg-store-"));
  tmpDirs.push(d);
  return d;
};
after(() => {
  setStoreForTests(null);
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

const durable = (store) => ({ ...store, kind: "file" }); // a memory store that claims to be durable, for the settings tests

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  delete process.env.GOOGLE_REFRESH_TOKEN;
  delete process.env.GOOGLE_SHEET_ID;
  process.env.GOOGLE_CLIENT_ID = "client-id";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";
  process.env.GOOGLE_REDIRECT_URI = "http://localhost:3000/api/auth/google/callback";
  setStoreForTests(durable(createMemoryStore()));
  forgetSettingsCache();
  forgetGoogleConnection();
});

// ---------------------------------------------------------------- the three backends

/** The behaviour every backend must share. `advance` moves that backend's clock forward. */
async function behavesLikeAStore(store, advance) {
  assert.equal(await store.get("a"), null);
  await store.set("a", "1");
  assert.equal(await store.get("a"), "1");
  await store.set("a", "2");
  assert.equal(await store.get("a"), "2", "set overwrites");
  await store.del("a");
  assert.equal(await store.get("a"), null);
  await store.del("a"); // deleting what isn't there is fine

  assert.equal(await store.setIfAbsent("once", "x", 60), true);
  assert.equal(await store.setIfAbsent("once", "y", 60), false, "taken");
  assert.equal(await store.get("once"), "x", "the first writer wins");

  await store.set("short", "v", 5);
  assert.equal(await store.setIfAbsent("brief", "x", 5), true);
  assert.equal(await store.get("short"), "v");
  await advance(6000);
  assert.equal(await store.get("short"), null, "forgotten after its time");
  assert.equal(await store.get("once"), "x", "something with a longer time is still there");
  assert.equal(await store.setIfAbsent("brief", "z", 60), true, "free again once it expired");
  assert.equal(await store.get("brief"), "z");

  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => store.setIfAbsent("race", String(i), 60)));
  assert.equal(results.filter(Boolean).length, 1, "of many simultaneous claims, exactly one wins");
}

test("memory store", async () => {
  let t = 1_000_000;
  await behavesLikeAStore(createMemoryStore(() => t), (ms) => (t += ms));
});

test("file store: same behaviour, and it survives a restart", async () => {
  const dir = tmp();
  let t = 1_000_000;
  await behavesLikeAStore(createFileStore(() => t, dir), (ms) => (t += ms));

  const first = createFileStore(() => t, dir);
  await first.set("kept", "yes");
  assert.equal(await createFileStore(() => t, dir).get("kept"), "yes", "a new instance sees what the old one saved");
});

test("file store: a damaged file is treated as empty, not a crash", async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "store.json"), "{ not json");
  const store = createFileStore(Date.now, dir);
  assert.equal(await store.get("x"), null);
  await store.set("x", "1");
  assert.equal(await store.get("x"), "1");
  fs.writeFileSync(path.join(dir, "store.json"), JSON.stringify(["a", "list"]));
  assert.equal(await store.get("x"), null);
});

/** A stand-in for Upstash's REST API: POST a JSON command, get {result} back. Only the commands we use. */
function fakeUpstash({ token = "tok" } = {}) {
  const data = new Map();
  const log = [];
  let t = Date.now();
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (status, obj) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: "Unauthorized" });
      const cmd = JSON.parse(body);
      log.push(cmd);
      for (const [k, e] of data) if (e.exp !== null && e.exp <= t) data.delete(k);
      const [name, key, value, ...rest] = cmd;
      if (name === "GET") return send(200, { result: data.get(key)?.v ?? null });
      if (name === "DEL") return send(200, { result: data.delete(key) ? 1 : 0 });
      if (name === "SET") {
        const ex = rest.indexOf("EX");
        const exp = ex >= 0 ? t + Number(rest[ex + 1]) * 1000 : null;
        if (rest.includes("NX") && data.has(key)) return send(200, { result: null });
        data.set(key, { v: value, exp });
        return send(200, { result: "OK" });
      }
      return send(400, { error: `ERR unknown command '${name}'` });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        data,
        log,
        advance: (ms) => (t += ms),
        close: () => new Promise((r) => server.close(r)),
      })
    )
  );
}

test("Upstash store: same behaviour over HTTP, sends the key as a Bearer token, and prefixes its keys", async () => {
  const fake = await fakeUpstash();
  try {
    await behavesLikeAStore(createUpstashStore(fake.url, "tok"), fake.advance);
    assert.ok(fake.log.length > 10);
    assert.ok(fake.log.every((cmd) => String(cmd[1]).startsWith("dg:")), "every key is namespaced");
    assert.ok(fake.log.some((cmd) => cmd.includes("NX") && cmd.includes("EX")), "claims use SET … EX … NX");
  } finally {
    await fake.close();
  }
});

test("Upstash store: a wrong key and an unreachable service give plain-words errors, never a hang", async () => {
  const fake = await fakeUpstash();
  try {
    await assert.rejects(
      () => createUpstashStore(fake.url, "wrong").get("a"),
      (e) => e instanceof StoreError && /refused the saved key/.test(e.message)
    );
  } finally {
    await fake.close();
  }
  await assert.rejects(
    () => createUpstashStore(fake.url, "tok").get("a"), // the server is gone now
    (e) => e instanceof StoreError && /Couldn't reach the storage service/.test(e.message)
  );
});

test("which store is used: Upstash when its settings exist, a file on a normal computer, memory when told or hosted", () => {
  setStoreForTests(null);
  const saved = { ...process.env };
  try {
    process.env.DG_STORE = "memory";
    assert.equal(getStore().kind, "memory");
    assert.equal(storeIsDurable(), false);

    delete process.env.DG_STORE;
    delete process.env.VERCEL;
    assert.equal(getStore().kind, "file");

    process.env.VERCEL = "1"; // hosted, no storage added yet
    assert.equal(getStore().kind, "memory");

    process.env.KV_REST_API_URL = "https://example.upstash.io";
    process.env.KV_REST_API_TOKEN = "t";
    assert.equal(getStore().kind, "upstash");
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "t";
    assert.equal(getStore().kind, "upstash", "the other pair of names works too");
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

// ---------------------------------------------------------------- encrypted secrets

test("secrets: round trip, random every time, tamper-proof, and tied to SESSION_SECRET", () => {
  const sealed = sealSecret(TOKEN, SECRET);
  assert.ok(!sealed.includes(TOKEN), "the plain value is not visible");
  assert.notEqual(sealed, sealSecret(TOKEN, SECRET), "a fresh random start each time");
  assert.equal(openSecret(sealed, SECRET), TOKEN);
  assert.equal(openSecret(sealed, "z".repeat(40)), null, "a different SESSION_SECRET can't read it");

  const [v, iv, body, tag] = sealed.split(".");
  const flipped = Buffer.from(body, "base64url");
  flipped[0] ^= 1;
  assert.equal(openSecret([v, iv, flipped.toString("base64url"), tag].join("."), SECRET), null, "altered text is rejected");
  for (const junk of ["", "v1", "v1.a.b", "v2.a.b.c", `${sealed}.extra`, "not a secret"]) {
    assert.equal(openSecret(junk, SECRET), null, junk);
  }
});

// ---------------------------------------------------------------- saved settings

test("saving the Google connection: stored encrypted, read back, and picked over the old environment variable", async () => {
  const store = durable(createMemoryStore());
  setStoreForTests(store);
  process.env.GOOGLE_REFRESH_TOKEN = "env-token";
  assert.equal(await getRefreshToken(), "env-token", "nothing saved yet: the environment variable still works");

  await saveRefreshToken(TOKEN);
  const raw = await store.get("google:refresh_token");
  assert.ok(raw && !raw.includes(TOKEN), "what sits in storage is not the token itself");
  assert.equal(await getRefreshToken(), TOKEN, "what was saved by clicking wins");
});

test("a changed SESSION_SECRET makes the saved connection unreadable, so the owner is asked to connect again", async () => {
  await saveRefreshToken(TOKEN);
  process.env.SESSION_SECRET = "n".repeat(40);
  forgetSettingsCache();
  assert.equal(await getRefreshToken(), null);
});

test("it refuses to 'save' where nothing would last, and says so before the owner clicks", async () => {
  setStoreForTests(createMemoryStore()); // memory: gone after a restart
  assert.equal(canSaveConnection(), false);
  await assert.rejects(() => saveRefreshToken(TOKEN), /nowhere safe to save/);
  await assert.rejects(() => saveTrackerSheetId("sheet"), /nowhere safe to save/);

  setStoreForTests(durable(createMemoryStore()));
  assert.equal(canSaveConnection(), true);
  delete process.env.SESSION_SECRET;
  assert.equal(canSaveConnection(), false, "no SESSION_SECRET, no key to encrypt with");
});

test("the tracker sheet id: saved value first, then the environment variable, and 'not set up' when neither", async () => {
  assert.equal(await trackerConfigured(), false);
  process.env.GOOGLE_SHEET_ID = "env-sheet";
  assert.equal(await getTrackerSheetId(), "env-sheet");
  await saveTrackerSheetId("saved-sheet");
  assert.equal(await getTrackerSheetId(), "saved-sheet");
  assert.equal(await trackerConfigured(), true);
});

test("if storage is down, the environment variables still work; with neither, the problem is reported", async () => {
  const down = async () => {
    throw new StoreError("down");
  };
  setStoreForTests({ kind: "upstash", get: down, set: down, setIfAbsent: down, del: down });
  process.env.GOOGLE_SHEET_ID = "env-sheet";
  process.env.GOOGLE_REFRESH_TOKEN = "env-token";
  assert.equal(await getTrackerSheetId(), "env-sheet");
  assert.equal(await getRefreshToken(), "env-token");
  delete process.env.GOOGLE_REFRESH_TOKEN;
  forgetSettingsCache();
  await assert.rejects(() => getRefreshToken(), StoreError);
  assert.equal(await trackerConfigured(), true);
});

// ---------------------------------------------------------------- the Google client

test("the Google client finds the saved token by itself, and says plainly when there is none", async () => {
  await assert.rejects(() => getAuthedClient().ensureRefreshToken(), (e) => e.message === NOT_CONNECTED_MESSAGE);
  assert.doesNotMatch(NOT_CONNECTED_MESSAGE, /GOOGLE_|\.env/);

  await saveRefreshToken(TOKEN);
  forgetGoogleConnection();
  const client = getAuthedClient();
  await client.ensureRefreshToken();
  assert.equal(client.credentials.refresh_token, TOKEN);
  assert.equal(getAuthedClient(), client, "one shared client, so its access token is reused");
});

test("every Google request loads the token first, so nothing has to be set up in code", async () => {
  await saveRefreshToken(TOKEN);
  forgetGoogleConnection();
  const client = getAuthedClient();
  let refreshedWith = null;
  client.refreshTokenNoCache = async (refreshToken) => {
    refreshedWith = refreshToken; // stands in for Google, so this test never leaves the computer
    return { tokens: { access_token: "access-1", expiry_date: Date.now() + 3_600_000 }, res: null };
  };
  const { headers } = await client.getRequestMetadataAsync("https://sheets.googleapis.com/v4/spreadsheets/x");
  assert.equal(refreshedWith, TOKEN, "the saved token was used for the refresh");
  assert.equal(headers.get("authorization"), "Bearer access-1");
});

test("a connection saved on another server is picked up here after the next check, and a storage hiccup keeps the old one", async () => {
  const store = durable(createMemoryStore());
  setStoreForTests(store);
  await saveRefreshToken(TOKEN);
  forgetGoogleConnection();
  const client = getAuthedClient();
  await client.ensureRefreshToken();

  // another instance reconnects Google
  await saveRefreshToken("1//a-newer-token");
  client.checkedAt = 0; // the half-minute re-check is due
  await client.ensureRefreshToken();
  assert.equal(client.credentials.refresh_token, "1//a-newer-token");

  // storage stumbles at the next check: keep working with what we have
  const down = async () => {
    throw new StoreError("down");
  };
  setStoreForTests({ kind: "upstash", get: down, set: down, setIfAbsent: down, del: down });
  forgetSettingsCache();
  client.checkedAt = 0;
  await client.ensureRefreshToken();
  assert.equal(client.credentials.refresh_token, "1//a-newer-token");
});
