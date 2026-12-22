// Tally sending its figures to this site (the add-on in tally-addon/): the key, what is accepted and refused, how it is
// kept, and that the rest of the app reads it like any other Tally. The XML here is written by hand to match the add-on;
// it is NOT from a real TallyPrime, so the first real delivery is still the real test.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEVELOPERS, MOTORS, startFakeTally } from "./support/fake-tally.mjs";
import { POST } from "../src/app/api/tally/push/route.ts";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";
import { checkMcpToken, checkPushToken, forgetSettingsCache, newMcpKey, newPushKey, notePushProblem, pushProblem, removePush, saveMcpKey, savePushKey, saveTallyConnection } from "../src/lib/settings.ts";
import { addonSettings } from "../src/lib/tally/addon.ts";
import { loadBooks, profitAndLoss, snapshot } from "../src/lib/tally/books.ts";
import { MAX_PUSH_BYTES, pushedCompanies, readPush, staleWarning } from "../src/lib/tally/push.ts";
import { financialYearStart } from "../src/lib/tally/requests.ts";
import { accountSnapshots, chosenCompanies, forgetTallyCache, getBooks, tallyConfigured } from "../src/lib/tally/service.ts";
import { addDays, todayIST } from "../src/lib/dates.ts";

const TODAY = todayIST();
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const loose = (iso) => iso.split("-").map(Number).join("-"); // 2026-04-01 -> 2026-4-1, as the add-on writes it
const tag = (t, v) => `<${t}>${v}</${t}>`;

/** What the add-on sends for one company. */
function delivery(c, o = {}) {
  const to = o.to ?? TODAY;
  const parent = (p) => tag("PARENT", p ? esc(p) : "&#4; Primary");
  return (
    `<ENVELOPE>${tag("DGFORMAT", 1)}${tag("DGCOMPANY", esc(o.name ?? c.name))}${tag("DGFROMDATE", loose(o.from ?? financialYearStart(to)))}${tag("DGTODATE", loose(to))}` +
    c.ledgers.filter((l) => l[2] !== 0).map(([n, p, v]) => tag("LEDGER", tag("NAME", esc(n)) + parent(p) + tag("CLOSINGBALANCE", (o.unsigned ? Math.abs(v) : v).toFixed(2)) + tag("SIDE", v < 0 ? "Dr" : "Cr"))).join("") +
    c.groups.map(([n, p]) => tag("GROUP", tag("NAME", esc(n)) + parent(p))).join("") +
    c.stock.map(([n, g, op, cl, q]) => tag("STOCKITEM", tag("NAME", esc(n)) + parent(g) + tag("OPENINGVALUE", op) + tag("CLOSINGVALUE", cl) + tag("CLOSINGBALANCE", q))).join("") +
    c.stockGroups.map(([n, p]) => tag("STOCKGROUP", tag("NAME", esc(n)) + parent(p))).join("") +
    `${o.noEnd ? "" : tag("DGEND", 1)}</ENVELOPE>`
  );
}
const post = (body, key, headers = {}) =>
  POST(new Request("https://site.example/api/tally/push", { method: "POST", body, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers } }));
const refusedWith = (xml, message) => assert.throws(() => readPush(Buffer.from(xml)), (e) => e.name === "TallyError" && message.test(e.message));

let store;
let key;
beforeEach(async () => {
  process.env.SESSION_SECRET = "p".repeat(40);
  for (const k of ["TALLY_URL", "TALLY_API_KEY", "TALLY_COMPANIES", "MCP_API_KEY"]) delete process.env[k];
  store = { ...createMemoryStore(), kind: "file" };
  setStoreForTests(store);
  forgetSettingsCache();
  forgetTallyCache();
  key = newPushKey();
  await savePushKey(key);
});

test("a delivery gives exactly the figures this app would have read by asking Tally itself", async () => {
  const f = await startFakeTally();
  try {
    const conn = { url: f.url, key: null, keyHeader: "Authorization", debitIsNegative: true };
    for (const c of [MOTORS, DEVELOPERS]) {
      const asked = await loadBooks(conn, c.name, TODAY);
      const sent = readPush(Buffer.from(delivery(c)));
      assert.deepEqual(profitAndLoss(sent), profitAndLoss(asked));
      assert.deepEqual(snapshot(sent), snapshot(asked));
      assert.deepEqual(sent.stock, asked.stock);
    }
  } finally {
    await f.close();
  }
});

test("Dr and Cr come from the add-on's own word, whatever sign the number has", () => {
  assert.deepEqual(readPush(Buffer.from(delivery(MOTORS, { unsigned: true }))), readPush(Buffer.from(delivery(MOTORS))));
});

test("UTF-16 is read too", () => {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(delivery(MOTORS), "utf16le")]);
  assert.equal(readPush(bytes).company, MOTORS.name);
});

test("end to end: both companies arrive, and the rest of the app reads them", async () => {
  assert.equal(await tallyConfigured(), false);
  for (const c of [MOTORS, DEVELOPERS]) {
    const res = await post(delivery(c), key);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<STATUS>1<\/STATUS>/);
  }
  assert.deepEqual(await chosenCompanies(), ["Acme Developers", "Acme Motors"]);
  const snaps = await accountSnapshots();
  assert.ok(snaps.every((s) => s.ok));
  assert.equal(snaps[1].snapshot.net_result, 1290000);
  assert.equal((await getBooks("motors", TODAY)).asOn, TODAY);
  await assert.rejects(() => getBooks("motors", "2025-03-31"), /latest figures only/);
});

test("a newer delivery replaces the older one at once", async () => {
  await post(delivery(DEVELOPERS), key);
  assert.equal((await getBooks("developers")).ledgers.find((l) => l.name === "ICICI Bank").credit, -900000);
  await new Promise((r) => setTimeout(r, 5));
  await post(delivery({ ...DEVELOPERS, ledgers: [["ICICI Bank", "Bank Accounts", -5]] }), key);
  assert.equal((await getBooks("developers")).ledgers[0].credit, -5);
  assert.equal((await pushedCompanies()).length, 1);
});

test("only the right key gets in, and the two kinds of key can't stand in for each other", async () => {
  const mcp = newMcpKey();
  await saveMcpKey(mcp);
  for (const wrong of [null, "", "x", key.slice(0, -1), newPushKey(), mcp]) assert.equal((await post(delivery(MOTORS), wrong)).status, 401);
  assert.equal(await checkMcpToken(key), "bad", "the key on Tally's computer can't open the inbox and calendar");
  assert.deepEqual(await pushedCompanies(), []);

  const next = newPushKey();
  await savePushKey(next);
  assert.equal(await checkPushToken(key), "bad", "a replaced key is dead immediately");
  assert.equal(await checkPushToken(next), "ok");
  store.get = async () => { throw new Error("down"); };
  assert.equal((await post(delivery(MOTORS), next)).status, 503, "can't check means can't come in");
});

test("a wrong key is refused before the body is read", async () => {
  let read = false;
  const body = new ReadableStream({ pull(c) { read = true; c.enqueue(new Uint8Array(1)); c.close(); } }, { highWaterMark: 0 });
  const res = await POST(new Request("https://site.example/x", { method: "POST", body, duplex: "half", headers: { Authorization: "Bearer nope" } }));
  assert.equal(res.status, 401);
  assert.equal(read, false);
});

test("the key, the figures and the company names can't be read in storage", async () => {
  const written = [];
  const set = store.set;
  store.set = (k, v, t) => (written.push(k, v), set(k, v, t));
  await savePushKey(key);
  await post(delivery(MOTORS), key);
  const all = written.join("\n");
  for (const s of [key, "Acme", "HDFC", "1250000"]) assert.ok(!all.includes(s), s);
});

test("anything incomplete or odd is refused, with the reason", () => {
  const whole = delivery(MOTORS);
  refusedWith(whole.slice(0, whole.length / 2), /incomplete/);
  refusedWith(delivery(MOTORS, { noEnd: true }), /incomplete/);
  refusedWith("<ENVELOPE><X>1</X></ENVELOPE>", /isn't data from the DesGro add-on/);
  refusedWith("hello", /incomplete/);
  refusedWith(delivery(MOTORS, { name: "" }), /company name/);
  refusedWith(delivery({ ...MOTORS, ledgers: [] }), /no ledgers/);
  refusedWith(delivery({ ...MOTORS, groups: [] }), /no groups/);
  refusedWith(delivery(MOTORS, { to: addDays(TODAY, -5) }), /isn't today/);
  refusedWith(delivery(MOTORS, { from: addDays(financialYearStart(TODAY), 30) }), /financial year/);
  refusedWith(delivery(MOTORS, { to: "2026-2-31", from: "2025-04-01" }), /dates are missing/);
});

test("a bad delivery leaves the good figures alone, and Setup can say why", async () => {
  await post(delivery(MOTORS), key);
  const res = await post(delivery(MOTORS).slice(0, 900), key);
  assert.equal(res.status, 422);
  assert.match(await res.text(), /<STATUS>0<\/STATUS>/);
  assert.match((await pushProblem()).message, /incomplete/);
  assert.equal((await getBooks("motors")).ledgers.length, 16);
});

test("a delivery that is too large is refused, whether or not it admits its size", async () => {
  const big = "x".repeat(MAX_PUSH_BYTES + 1);
  assert.equal((await post(big, key)).status, 413);
  const stream = new Blob([big]).stream();
  const res = await POST(new Request("https://site.example/x", { method: "POST", body: stream, duplex: "half", headers: { Authorization: `Bearer ${key}` } }));
  assert.equal(res.status, 413);
});

test("a balance without Dr or Cr is counted and reported, not guessed", () => {
  const books = readPush(Buffer.from(delivery(DEVELOPERS).replace("<SIDE>Dr</SIDE>", "<SIDE></SIDE>")));
  assert.match(books.warnings[0], /1 balance couldn't be read/);
});

test("figures that stopped arriving say so; recent ones don't", () => {
  const now = Date.now();
  assert.equal(staleWarning(new Date(now - 60 * 60 * 1000).toISOString(), now), null);
  assert.match(staleWarning(new Date(now - 25 * 60 * 60 * 1000).toISOString(), now), /may be out of date/);
});

test("a direct connection wins over deliveries", async () => {
  await post(delivery(MOTORS), key);
  await saveTallyConnection({ url: "http://127.0.0.1:1", key: null, keyHeader: "Authorization", debitIsNegative: true, companies: ["Direct Co"] });
  assert.deepEqual(await chosenCompanies(), ["Direct Co"]);
});

test("stopping deletes the key, the figures and the notes", async () => {
  await post(delivery(MOTORS), key);
  await notePushProblem("x");
  const deleted = [];
  const del = store.del;
  store.del = (k) => (deleted.push(k), del(k));
  await removePush();
  assert.equal(await checkPushToken(key), "off");
  assert.deepEqual(await pushedCompanies(), []);
  assert.equal(await pushProblem(), null);
  assert.ok(deleted.some((k) => k.startsWith("tally:push:books:")));
  assert.equal(await tallyConfigured(), false);
});

test("the settings file holds the address and key, and nothing can break out of its quotes", () => {
  const file = addonSettings("https://site.example/api/tally/push", key);
  assert.ok(file.includes(`"https://site.example/api/tally/push"`) && file.includes(`"Authorization: Bearer ${key}"`));
  assert.throws(() => addonSettings('https://a"b', key));
  assert.throws(() => addonSettings("https://a", "k\r\n[Function: X]"));
});

test("the add-on: writes the tags the site reads, only reads Tally, and holds no key", () => {
  const tdl = fs.readFileSync(new URL("../tally-addon/DesgroPush.tdl", import.meta.url), "utf8");
  const code = tdl.split("\n").filter((l) => !l.trim().startsWith(";")).join("\n");
  const tags = new Set([...code.matchAll(/XML Tag\s*:\s*"([^"]+)"/g)].map((m) => m[1]));
  for (const t of ["DGFORMAT", "DGCOMPANY", "DGFROMDATE", "DGTODATE", "LEDGER", "GROUP", "STOCKITEM", "STOCKGROUP", "NAME", "PARENT", "CLOSINGBALANCE", "SIDE", "OPENINGVALUE", "CLOSINGVALUE", "DGEND"]) {
    assert.ok(tags.has(t), t);
  }
  assert.doesNotMatch(code, /import|new object|save target|\balter\b|\bdelete\b|\bcreate\b/i);
  assert.doesNotMatch(code, /dgtally_|https?:/);
  // Every definition a Form, Part, Line, Repeat or Filter names is really there.
  const names = (kind) => new Set([...code.matchAll(new RegExp(`\\[${kind}: ([^\\]]+)\\]`, "g"))].map((m) => m[1].trim()));
  const used = (attr) => [...code.matchAll(new RegExp(`^\\s*${attr}\\s*:\\s*(.+)$`, "gm"))].flatMap((m) => m[1].split(/[,:]/).map((s) => s.trim()));
  const parts = names("Part"), lines = names("Line"), fields = names("Field"), collections = names("Collection");
  for (const p of used("Parts")) assert.ok(parts.has(p), p);
  for (const l of used("Line")) assert.ok(lines.has(l), l);
  for (const f of used("Fields")) assert.ok(fields.has(f), f);
  for (const r of used("Repeat")) assert.ok(lines.has(r) || collections.has(r), r);
  for (const f of used("Filter")) assert.match(code, new RegExp(`^\\s*${f}\\s*:`, "m"));
});
