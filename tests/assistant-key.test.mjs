// The assistant's Anthropic key: pasted by the owner in Setup, checked, kept sealed, and read by the chat.
// Nothing here touches the network: the check against Anthropic runs on a fake fetch.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";
import {
  anthropicKeyInfo,
  canSaveConnection,
  forgetSettingsCache,
  getAnthropicKey,
  keyHint,
  removeAnthropicKey,
  saveAnthropicKey,
} from "../src/lib/settings.ts";
import { chatApiKey, chatConfigured } from "../src/lib/chat/config.ts";
import { cleanApiKey, verifyApiKey } from "../src/lib/chat/key.ts";

const SECRET = "k".repeat(40);
const KEY = "sk-ant-api03-AbCdEf0123456789_-AbCdEf0123456789wXyZ";
const OTHER = "sk-ant-api03-ZzZzZz9876543210_-ZzZzZz9876543210QqQq";

const durable = (store) => ({ ...store, kind: "file" }); // a memory store that claims to last

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  delete process.env.ANTHROPIC_API_KEY;
  setStoreForTests(durable(createMemoryStore()));
  forgetSettingsCache();
});

// ---------------------------------------------------------------- what was pasted

test("pasting: spaces, line breaks and quotes are tidied; anything that isn't a key is refused", () => {
  assert.equal(cleanApiKey(KEY), KEY);
  assert.equal(cleanApiKey(`  ${KEY}\n`), KEY, "copied with a trailing line break");
  assert.equal(cleanApiKey(`"${KEY}"`), KEY, "copied with quotes");
  assert.equal(cleanApiKey(`'${KEY}'`), KEY);

  for (const bad of [
    "",
    "   ",
    "hello",
    "sk-ant-",
    "sk-ant-short",
    "sk-proj-AbCdEf0123456789AbCdEf0123456789", // another company's key
    `${KEY} ${KEY}`, // two keys glued together
    `${KEY}!`,
    `sk-ant-${"a".repeat(500)}`,
    null,
    undefined,
    42,
    { key: KEY },
    [KEY],
  ]) {
    assert.equal(cleanApiKey(bad), null, String(bad).slice(0, 30));
  }
});

// ---------------------------------------------------------------- checking it with Anthropic (a fake one)

/** A stand-in for fetch that records what it was asked and answers as prepared. */
function fakeAnthropic(answer) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), method: init?.method ?? "GET", headers: Object.fromEntries(new Headers(init?.headers)), body: init?.body ?? null });
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  };
  return { seen, fetchImpl };
}

const err = (type, message) => ({ type: "error", error: { type, message } });

test("checking a key: a free 'list the models' request, nothing that costs money", async () => {
  const fake = fakeAnthropic({ status: 200, body: { data: [], has_more: false, first_id: null, last_id: null } });
  assert.deepEqual(await verifyApiKey(KEY, fake.fetchImpl), { ok: true });
  assert.equal(fake.seen.length, 1, "one request, no retries");
  const [req] = fake.seen;
  assert.equal(req.method, "GET");
  assert.match(req.url, /\/v1\/models\?limit=1$/, "the model list, not a message");
  assert.ok(req.headers["x-api-key"] === KEY || req.headers.authorization === `Bearer ${KEY}`, "the pasted key is what it signs in with");
  assert.equal(req.body, null, "no prompt is sent anywhere");
});

test("checking a key: wrong or switched-off keys are 'refused'; a network or service problem is not blamed on the key", async () => {
  for (const status of [401, 403]) {
    const r = await verifyApiKey(KEY, fakeAnthropic({ status, body: err("authentication_error", `invalid x-api-key ${KEY}`) }).fetchImpl);
    assert.equal(r.ok, false);
    assert.equal(r.why, "refused");
    assert.match(r.message, /didn't accept that key/);
    assert.ok(!r.message.includes(KEY), "the answer never repeats the key");
  }

  const offline = await verifyApiKey(KEY, fakeAnthropic(new TypeError("fetch failed")).fetchImpl);
  assert.deepEqual([offline.ok, offline.why], [false, "unreachable"]);

  for (const status of [429, 500, 529]) {
    const r = await verifyApiKey(KEY, fakeAnthropic({ status, body: err("api_error", "oops") }).fetchImpl);
    assert.deepEqual([r.ok, r.why], [false, "other"], String(status));
    assert.match(r.message, /try again/);
  }
});

// ---------------------------------------------------------------- keeping it

test("saving: sealed in storage (not the key itself), read back, last four characters only for display", async () => {
  const store = durable(createMemoryStore());
  setStoreForTests(store);
  assert.equal(await getAnthropicKey(), null);
  assert.equal(await anthropicKeyInfo(), null);
  assert.equal(await chatConfigured(), false);

  await saveAnthropicKey(KEY);
  const raw = await store.get("anthropic:api_key");
  assert.ok(raw && !raw.includes(KEY) && !raw.includes(KEY.slice(-12)), "storage holds ciphertext");
  assert.equal(await getAnthropicKey(), KEY);
  assert.equal(await chatApiKey(), KEY, "the chat reads the saved key");
  assert.equal(await chatConfigured(), true);

  const info = await anthropicKeyInfo();
  assert.deepEqual(info, { source: "saved", hint: keyHint(KEY) });
  assert.equal(info.hint, `…${KEY.slice(-4)}`);
  assert.ok(!JSON.stringify(info).includes(KEY.slice(0, -4)), "only the tail is ever shown");
});

test("the saved key wins over the old ANTHROPIC_API_KEY variable, which still works when nothing is saved", async () => {
  process.env.ANTHROPIC_API_KEY = OTHER;
  assert.equal(await getAnthropicKey(), OTHER, "nothing saved: the variable works, so existing setups keep running");
  assert.deepEqual(await anthropicKeyInfo(), { source: "env", hint: keyHint(OTHER) });

  await saveAnthropicKey(KEY);
  assert.equal(await getAnthropicKey(), KEY);
  assert.equal((await anthropicKeyInfo()).source, "saved");

  await saveAnthropicKey(OTHER.replace("ZzZzZz", "QqQqQq"));
  assert.equal(await getAnthropicKey(), OTHER.replace("ZzZzZz", "QqQqQq"), "pasting a new key replaces the old one");

  process.env.ANTHROPIC_API_KEY = "   ";
  await removeAnthropicKey();
  assert.equal(await getAnthropicKey(), null, "a blank variable is no key");
  assert.equal(await chatConfigured(), false);
});

test("removing the saved key: the assistant switches off (or falls back to the variable); other settings are untouched", async () => {
  await saveAnthropicKey(KEY);
  await removeAnthropicKey();
  assert.equal(await getAnthropicKey(), null);
  assert.equal(await anthropicKeyInfo(), null);

  await saveAnthropicKey(KEY);
  process.env.ANTHROPIC_API_KEY = OTHER;
  await removeAnthropicKey();
  assert.equal(await getAnthropicKey(), OTHER, "the site's own variable is not something Setup can delete");
  assert.equal((await anthropicKeyInfo()).source, "env");
});

test("a changed SESSION_SECRET makes the saved key unreadable, so the owner is asked to paste it again", async () => {
  await saveAnthropicKey(KEY);
  process.env.SESSION_SECRET = "n".repeat(40);
  forgetSettingsCache();
  assert.equal(await getAnthropicKey(), null);
  assert.equal(await chatConfigured(), false);
});

test("nowhere that lasts, no key is 'saved' and the owner is told why before pasting", async () => {
  setStoreForTests(createMemoryStore()); // memory: gone after a restart
  assert.equal(canSaveConnection(), false);
  await assert.rejects(() => saveAnthropicKey(KEY), /nowhere safe to save the assistant key/);
  assert.equal(await getAnthropicKey(), null);
});

test("if storage can't be reached the page still loads: 'not set up', not a crash; the endpoint is told why", async () => {
  const broken = durable(createMemoryStore());
  broken.get = async () => {
    throw new Error("storage is down");
  };
  setStoreForTests(broken);
  assert.equal(await chatConfigured(), false);
  assert.equal(await anthropicKeyInfo(), null);
  await assert.rejects(() => chatApiKey(), /storage is down/, "the chat endpoint can tell 'no key' from 'can't look'");

  process.env.ANTHROPIC_API_KEY = KEY;
  forgetSettingsCache();
  assert.equal(await chatApiKey(), KEY, "with the variable set, a storage outage doesn't stop the assistant");
});
