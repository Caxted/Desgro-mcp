// The connection key for other AI apps (the /api/mcp endpoint): made in Setup, kept only as a fingerprint,
// replaceable at once, and still compatible with the old MCP_API_KEY variable.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";
import { canSaveConnection, checkMcpToken, forgetSettingsCache, mcpKeyInfo, newMcpKey, removeMcpKey, saveMcpKey } from "../src/lib/settings.ts";

const SECRET = "k".repeat(40);
const ENV_KEY = "an-old-env-key-0123456789abcdef";
const durable = (store) => ({ ...store, kind: "file" }); // a memory store that claims to last

let store;
beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  delete process.env.MCP_API_KEY;
  store = durable(createMemoryStore());
  setStoreForTests(store);
  forgetSettingsCache();
});

test("a new key: recognisable, long, random every time", () => {
  const a = newMcpKey();
  const b = newMcpKey();
  assert.match(a, /^dgmcp_[A-Za-z0-9_-]{43}$/, "256 random bits, URL-safe, with a prefix");
  assert.notEqual(a, b);
});

test("nothing anywhere: connecting from other apps is simply off, and says so", async () => {
  assert.equal(await mcpKeyInfo(), null);
  assert.equal(await checkMcpToken("anything"), "off");
  assert.equal(await checkMcpToken(""), "off");
});

test("a key made in Setup: kept only as a fingerprint, and only that exact key gets in", async () => {
  const key = newMcpKey();
  const { createdAt } = await saveMcpKey(key);
  assert.ok(!isNaN(Date.parse(createdAt)));

  const raw = await store.get("mcp:connection_key");
  assert.ok(raw && !raw.includes(key) && !raw.includes(key.slice(8)), "storage holds a fingerprint, not the key");
  assert.deepEqual(await mcpKeyInfo(), { source: "saved", createdAt });
  assert.ok(!JSON.stringify(await mcpKeyInfo()).includes(key));

  assert.equal(await checkMcpToken(key), "ok");
  for (const wrong of ["", "dgmcp_", key.slice(0, -1), `${key}x`, key.toUpperCase(), newMcpKey(), "Bearer " + key]) {
    assert.equal(await checkMcpToken(wrong), "bad", wrong.slice(0, 20));
  }
});

test("making a new key locks out the old one at once (no waiting for a cache)", async () => {
  const first = newMcpKey();
  await saveMcpKey(first);
  assert.equal(await checkMcpToken(first), "ok");

  const second = newMcpKey();
  await saveMcpKey(second);
  assert.equal(await checkMcpToken(first), "bad", "the old key is dead immediately");
  assert.equal(await checkMcpToken(second), "ok");
});

test("the old MCP_API_KEY variable still works until a key is made; then only the new key does", async () => {
  process.env.MCP_API_KEY = ENV_KEY;
  assert.deepEqual(await mcpKeyInfo(), { source: "env" });
  assert.equal(await checkMcpToken(ENV_KEY), "ok", "existing setups keep working");
  assert.equal(await checkMcpToken("nope"), "bad");
  assert.equal(await checkMcpToken(""), "bad");

  const key = newMcpKey();
  await saveMcpKey(key);
  assert.equal(await checkMcpToken(key), "ok");
  assert.equal(await checkMcpToken(ENV_KEY), "bad", "a key made in Setup replaces the variable, so a leaked variable can be shut off");

  await removeMcpKey();
  assert.equal(await checkMcpToken(key), "bad");
  assert.equal(await checkMcpToken(ENV_KEY), "ok", "with the saved key gone, the variable is all there is");
  process.env.MCP_API_KEY = "   ";
  assert.equal(await checkMcpToken("   "), "off", "a blank variable is no key");
});

test("removing the key switches other apps off", async () => {
  const key = newMcpKey();
  await saveMcpKey(key);
  await removeMcpKey();
  assert.equal(await mcpKeyInfo(), null);
  assert.equal(await checkMcpToken(key), "off");
});

test("a changed SESSION_SECRET can't verify the fingerprint, so everyone is kept out until a new key is made", async () => {
  const key = newMcpKey();
  await saveMcpKey(key);
  process.env.SESSION_SECRET = "n".repeat(40);
  assert.equal(await checkMcpToken(key), "bad");
  process.env.MCP_API_KEY = ENV_KEY;
  assert.equal(await checkMcpToken(ENV_KEY), "bad", "the variable doesn't sneak back in once a key has been made");

  const fresh = newMcpKey();
  await saveMcpKey(fresh); // the owner makes a new one, under the new secret
  assert.equal(await checkMcpToken(fresh), "ok");
});

test("no lasting storage or no SESSION_SECRET: no key is made, and the owner is told why before clicking", async () => {
  setStoreForTests(createMemoryStore()); // memory: gone after a restart
  assert.equal(canSaveConnection(), false);
  await assert.rejects(() => saveMcpKey(newMcpKey()), /nowhere safe to save the connection key/);

  setStoreForTests(durable(createMemoryStore()));
  delete process.env.SESSION_SECRET;
  await assert.rejects(() => saveMcpKey(newMcpKey()), /nowhere safe/);
});

test("if storage can't be reached, nobody is let in (never a guess)", async () => {
  process.env.MCP_API_KEY = ENV_KEY;
  const broken = durable(createMemoryStore());
  broken.get = async () => {
    throw new Error("storage is down");
  };
  setStoreForTests(broken);
  assert.equal(await checkMcpToken(ENV_KEY), "error", "even the right key waits: it might have been replaced");
  assert.equal(await mcpKeyInfo().then((i) => i?.source), "env", "the page itself still loads");
});

test("a damaged saved value is ignored rather than crashing, and falls back to what is set elsewhere", async () => {
  await store.set("mcp:connection_key", "{not json");
  assert.equal(await mcpKeyInfo(), null);
  assert.equal(await checkMcpToken("x"), "off");
  await store.set("mcp:connection_key", JSON.stringify({ h: 5 }));
  assert.equal(await checkMcpToken("x"), "off");
});
