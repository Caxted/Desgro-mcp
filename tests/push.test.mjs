// Notifications while the app is closed: who gets one, when, and only once. No real push service is called.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { addDevice, cleanSubscription, publicKey, pushReady, removeDevice, runPush, runToken } from "../src/lib/push.ts";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";

const OWNER = "owner@example.com";
const sub = (id = "a", host = "fcm.googleapis.com") => ({ endpoint: `https://${host}/fcm/send/${id}`, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } });
const clock = async () => new Response("{}", { status: 200 });
/** The calendar stand-in has one meeting: Standup, 14 Dec 2026, 10:00 in India. */
const at = (time, day = "14") => new Date(`2026-12-${day}T${time}:00+05:30`);

let sent;
let store;
const send = async (device, notice) => void sent.push({ to: device.subscription.endpoint.at(-1), ...notice });
beforeEach(() => {
  sent = [];
  store = { ...createMemoryStore(), kind: "upstash" };
  setStoreForTests(store);
  Object.assign(process.env, { SESSION_SECRET: "s".repeat(40), ALLOWED_EMAILS: OWNER, QSTASH_TOKEN: "q", GOOGLE_REDIRECT_URI: "https://app.example/api/auth/google/callback" });
});
async function on(id = "a", email = OWNER) {
  await addDevice({ email, subscription: sub(id) }, { send, fetchImpl: clock });
  sent = [];
}

test("it is offered only where it can work", () => {
  assert.equal(pushReady(), true);
  delete process.env.QSTASH_TOKEN;
  assert.equal(pushReady(), false);
  process.env.QSTASH_TOKEN = "q";
  process.env.GOOGLE_REDIRECT_URI = "http://localhost:3000/x";
  assert.equal(pushReady(), false);
});

test("only the real push services are accepted as an address", () => {
  for (const host of ["fcm.googleapis.com", "web.push.apple.com", "updates.push.services.mozilla.com", "wns2-pn1p.notify.windows.com"]) assert.ok(cleanSubscription(sub("a", host)), host);
  for (const bad of [null, {}, sub("a", "evil.example"), sub("a", "fcm.googleapis.com.evil.example"), sub("a", "fcm.googleapis.com:8443"), { ...sub(), endpoint: "http://fcm.googleapis.com/x" }, { ...sub(), keys: { p256dh: "x", auth: "y" } }]) {
    assert.equal(cleanSubscription(bad), null, JSON.stringify(bad));
  }
});

test("turning on starts one clock that carries its own key, and sends a first notice", async () => {
  const calls = [];
  await addDevice({ email: OWNER, subscription: sub() }, { send, fetchImpl: async (url, init) => (calls.push({ url, headers: init.headers }), clock()) });
  assert.equal(calls[0].url, "https://qstash.upstash.io/v2/schedules/https://app.example/api/push/run");
  assert.equal(calls[0].headers["Upstash-Cron"], "*/5 * * * *");
  assert.equal(calls[0].headers["Upstash-Forward-Authorization"], `Bearer ${runToken()}`);
  assert.equal(sent[0].title, "Notifications are on");
  assert.equal(await publicKey(), await publicKey());
  assert.doesNotMatch(await store.get("push:devices"), /fcm|owner/, "saved sealed");
});

test("if the clock or the first notice fails, the device isn't kept", async () => {
  await assert.rejects(addDevice({ email: OWNER, subscription: sub() }, { send, fetchImpl: async () => new Response("", { status: 401 }) }));
  await assert.rejects(addDevice({ email: OWNER, subscription: sub() }, { send: async () => Promise.reject(new Error("no")), fetchImpl: clock }));
  assert.equal(await runPush({ now: at("09:45"), send }), 0);
});

test("a meeting is announced 20 minutes before, once, on every device", async () => {
  await on("a");
  await on("b");
  assert.equal(await runPush({ now: at("09:35"), send }), 0, "too early");
  assert.equal(await runPush({ now: at("09:42"), send }), 1);
  assert.deepEqual(sent.map((s) => s.to), ["a", "b"]);
  assert.match(sent[0].title, /Standup starts in 18 min/);
  assert.equal(await runPush({ now: at("09:47"), send }), 0, "not twice");
});

test("tomorrow's meetings are announced at 8 in the evening, once", async () => {
  await on();
  assert.equal(await runPush({ now: at("19:55", "13"), send }), 0);
  assert.equal(await runPush({ now: at("20:00", "13"), send }), 1);
  assert.deepEqual([sent[0].title, /Standup/.test(sent[0].body)], ["Tomorrow: 1 meeting", true]);
  assert.equal(await runPush({ now: at("20:05", "13"), send }), 0);
  assert.equal(await runPush({ now: at("20:00", "14"), send }), 0, "nothing on the 15th");
});

test("a failed notice is tried again; a browser that is gone is forgotten", async () => {
  await on();
  const fail = (statusCode) => async () => Promise.reject(Object.assign(new Error("x"), { statusCode }));
  assert.equal(await runPush({ now: at("09:42"), send: fail(500) }), 0);
  assert.equal(await runPush({ now: at("09:47"), send }), 1);
  await store.del("push:sent:meeting:e1:2026-12-14T10:00:00+05:30");
  assert.equal(await runPush({ now: at("09:50"), send: fail(410) }), 0);
  await store.del("push:sent:meeting:e1:2026-12-14T10:00:00+05:30");
  assert.equal(await runPush({ now: at("09:55"), send }), 0);
});

test("turning off stops it, and so does being taken off the list of people", async () => {
  await on("a");
  await on("b", "old@example.com");
  assert.equal(await runPush({ now: at("09:42"), send }), 1);
  assert.deepEqual(sent.map((s) => s.to), ["a"]);
  await removeDevice(sub("a").endpoint);
  assert.equal(await runPush({ now: at("20:00", "13"), send }), 0);
});
