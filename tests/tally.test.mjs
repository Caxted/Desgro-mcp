// Tally (the company's accounting books): the XML reader, amounts and signs, the HTTP client, the figures, the saved
// connection, and the MCP tools. Everything runs against a pretend Tally (tests/support/fake-tally.mjs) over real HTTP.
// That proves the app copes with Tally's documented shapes and known quirks. It does not prove a real TallyPrime
// sends exactly these: that is the first thing to check with the client.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DEVELOPERS, MOTORS, startFakeTally } from "./support/fake-tally.mjs";
import { makeFakeGmail } from "./support/fake-gmail.mjs";
import { cleanTallyXml, findFirst, parseXml, textOf } from "../src/lib/tally/xml.ts";
import { creditPositive, describe as money, magnitude } from "../src/lib/tally/amounts.ts";
import { checkTallyUrl, cleanKeyHeader, cleanTallyKey, decodeAnswer, tallyExport } from "../src/lib/tally/client.ts";
import { collectionRequest, financialYearStart, tallyDate } from "../src/lib/tally/requests.ts";
import { ledgerView, listCompanies, loadBooks, profitAndLoss, snapshot } from "../src/lib/tally/books.ts";
import { accountSnapshots, forgetTallyCache, parseAsOn, resolveCompany } from "../src/lib/tally/service.ts";
import { createMemoryStore, getStore, setStoreForTests } from "../src/lib/store.ts";
import { forgetSettingsCache, getTallyConnection, removeTallyConnection, saveTallyConnection, tallyInfo } from "../src/lib/settings.ts";
import { buildServer } from "../src/lib/mcp-server.ts";
import { DEFAULT_WORDS } from "../src/lib/tally/categories.ts";

const SECRET = "t".repeat(40);
const durable = (store) => ({ ...store, kind: "file" });
const fakes = [];
const clients = [];

async function fake(options) {
  const f = await startFakeTally(options);
  fakes.push(f);
  return f;
}
const conn = (f, extra = {}) => ({ url: f.url, key: null, keyHeader: "Authorization", debitIsNegative: true, ...extra });
const saved = (f, extra = {}) => saveTallyConnection({ ...conn(f), companies: ["Acme Motors", "Acme Developers"], ...extra });
async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer().connect(b);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(a);
  clients.push(client);
  return client;
}
const json = (result) => JSON.parse(result.content[0].text);
const textOfResult = (result) => result.content[0].text;
const throwsTally = async (fn, code, message) => {
  await assert.rejects(fn, (e) => {
    assert.equal(e.name, "TallyError", String(e));
    assert.equal(e.code, code, e.message);
    if (message) assert.match(e.message, message);
    return true;
  });
};

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  for (const k of ["TALLY_URL", "TALLY_API_KEY", "TALLY_KEY_HEADER", "TALLY_COMPANIES", "TALLY_DEBIT_IS_POSITIVE"]) delete process.env[k];
  setStoreForTests(durable(createMemoryStore()));
  forgetSettingsCache();
  forgetTallyCache();
  globalThis.__fakeGmail = makeFakeGmail({ threadIds: [], threads: {}, counts: { threadsUnread: 0, messagesUnread: 0, threadsTotal: 0 } });
});
after(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await Promise.all(fakes.map((f) => f.close()));
});

// ---------------------------------------------------------------- reading XML

test("the XML reader copes with what Tally really sends", () => {
  const raw =
    '<?xml version="1.0"?><ENVELOPE><A NAME="Sharma &amp; Sons" X=\'1\'><P>&#4; Primary</P><Q>bad\u0004char</Q>' +
    "<R><![CDATA[a < b]]></R><!-- a comment --><S/></A><b>lower</b></ENVELOPE>";
  const env = findFirst(parseXml(cleanTallyXml(raw)), "ENVELOPE");
  const a = findFirst(env, "A");
  assert.equal(a.attrs.NAME, "Sharma & Sons");
  assert.equal(a.attrs.X, "1");
  assert.equal(textOf(findFirst(a, "P")), "Primary", "the &#4; marker Tally puts before Primary is dropped");
  assert.equal(textOf(findFirst(a, "Q")), "badchar", "a bare control character is dropped, not fatal");
  assert.equal(textOf(findFirst(a, "R")), "a < b");
  assert.ok(findFirst(a, "S"), "a self-closing tag is a node");
  assert.equal(textOf(findFirst(env, "B")), "lower", "tag names are matched in capitals");
});

test("a cut-off answer keeps what was read, and a tag bomb is refused", () => {
  const partial = findFirst(parseXml("<ENVELOPE><A>1</A><B>2"), "ENVELOPE");
  assert.equal(textOf(findFirst(partial, "A")), "1");
  assert.throws(() => parseXml("<a>".repeat(100)), (e) => e.name === "TallyError" && e.code === "too_big");
});

// ---------------------------------------------------------------- amounts and signs

test("amounts: sign convention, Dr/Cr text, Indian grouping, and things that aren't numbers", () => {
  assert.equal(creditPositive("-50000.00", true), -50000, "debit is negative: a debit");
  assert.equal(creditPositive("50000.00", true), 50000, "and a credit is positive");
  assert.equal(creditPositive("-50000.00", false), 50000, "the setting flips it");
  assert.equal(creditPositive("1,23,456.50 Dr", true), -123456.5, "text that says Dr wins, whatever the setting");
  assert.equal(creditPositive("1,23,456.50 Dr", false), -123456.5);
  assert.equal(creditPositive("500 Cr", false), 500);
  assert.equal(creditPositive("(500)", true), -500);
  assert.equal(creditPositive("\u2212300", true), -300, "a typographic minus");
  assert.equal(creditPositive("", true), 0);
  assert.equal(creditPositive("abc", true), null, "not a number: reported, never silently zero");
  assert.equal(creditPositive("1.2.3", true), null);
  assert.equal(magnitude("-1200.00"), 1200);

  assert.deepEqual(money(-50), { amount: 50, side: "Dr" });
  assert.deepEqual(money(75.5), { amount: 75.5, side: "Cr" });
  assert.deepEqual(money(0), { amount: 0, side: null });
  assert.deepEqual(money(0.1 + 0.2), { amount: 0.3, side: "Cr" }, "no floating point dust");
});

test("answers in UTF-8 or UTF-16 are both read, with the rupee sign intact", () => {
  const text = "<A>\u20B9 100</A>";
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, "utf16le").swap16()]);
  assert.equal(decodeAnswer(le), text);
  assert.equal(decodeAnswer(be), text);
  assert.equal(decodeAnswer(Buffer.from("<A>1</A>", "utf16le")), "<A>1</A>", "UTF-16 with no marker");
  assert.equal(decodeAnswer(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])), text);
  assert.equal(decodeAnswer(Buffer.from(text)), text);
});

// ---------------------------------------------------------------- the questions asked

test("requests are read-only exports, escape the company name, and use Tally's date form", () => {
  const xml = collectionRequest({ id: "X", company: "A & B <Ltd>", type: "Ledger", fetch: ["Name", "ClosingBalance"], from: "2025-04-01", to: "2026-03-31" });
  assert.match(xml, /<SVCURRENTCOMPANY>A &amp; B &lt;Ltd&gt;<\/SVCURRENTCOMPANY>/);
  assert.match(xml, /<SVFROMDATE TYPE="Date">1-Apr-2025</);
  assert.match(xml, /<SVTODATE TYPE="Date">31-Mar-2026</);
  assert.match(xml, /<FETCH>Name,ClosingBalance<\/FETCH>/);
  assert.match(xml, /<TALLYREQUEST>Export<\/TALLYREQUEST>/);
  assert.doesNotMatch(xml, /Import|Execute/i, "nothing this app sends can change a book");
  const env = findFirst(parseXml(xml), "ENVELOPE");
  assert.equal(textOf(findFirst(env, "SVCURRENTCOMPANY")), "A & B <Ltd>", "and it is well-formed");

  assert.equal(tallyDate("2026-04-01"), "1-Apr-2026");
  assert.equal(financialYearStart("2026-04-01"), "2026-04-01");
  assert.equal(financialYearStart("2026-03-31"), "2025-04-01");
  assert.equal(financialYearStart("2026-12-22"), "2026-04-01");
  assert.equal(financialYearStart("2026-01-15"), "2025-04-01");
});

test("addresses: only http(s) to a real host, no passwords in the address, never a cloud metadata address", () => {
  assert.equal(checkTallyUrl("localhost:9000").href, "http://localhost:9000/");
  assert.equal(checkTallyUrl("https://tally.example.com/gw").href, "https://tally.example.com/gw");
  assert.equal(checkTallyUrl("  192.168.1.20:9000 ").host, "192.168.1.20:9000");
  for (const bad of ["", "ftp://host", "javascript:alert(1)", "file:///etc/passwd", "https://user:pw@host", "http://169.254.169.254/latest", "http://metadata.google.internal", "http://"]) {
    assert.throws(() => checkTallyUrl(bad), (e) => e.name === "TallyError" && e.code === "bad_address", bad);
  }
  assert.equal(cleanTallyKey("  abc123  "), "abc123");
  assert.equal(cleanTallyKey("line\nbreak"), null, "a key can't carry a line break into a header");
  assert.equal(cleanTallyKey(""), null);
  assert.equal(cleanKeyHeader("X-Api-Key"), "X-Api-Key");
  assert.equal(cleanKeyHeader("bad header!"), "Authorization");
});

// ---------------------------------------------------------------- talking to Tally

test("the key goes to the gateway as a Bearer token, or raw in the header it names", async () => {
  const bearer = await fake({ key: "gw-secret-1" });
  assert.deepEqual(await listCompanies(conn(bearer, { key: "gw-secret-1" })), ["Acme Motors", "Acme Developers"]);
  assert.equal(bearer.requests[0].headers.authorization, "Bearer gw-secret-1");
  assert.equal(bearer.requests[0].id, "List of Companies", "Tally's built-in list is asked for first");

  const custom = await fake({ key: "gw-secret-2", keyHeader: "x-api-key" });
  assert.equal((await listCompanies(conn(custom, { key: "gw-secret-2", keyHeader: "X-Api-Key" }))).length, 2);
  assert.equal(custom.requests[0].headers["x-api-key"], "gw-secret-2");
  assert.equal(custom.requests[0].headers.authorization, undefined);
});

test("a wrong or missing key is 'refused', and says what to check", async () => {
  const f = await fake({ key: "right" });
  await throwsTally(() => listCompanies(conn(f, { key: "wrong" })), "refused", /refused the key/);
  await throwsTally(() => listCompanies(conn(f)), "refused");
});

test("every way the address can be wrong gets its own plain explanation", async () => {
  await throwsTally(async () => listCompanies(conn(await fake({ mode: "html" }))), "not_tally", /not like Tally/);
  await throwsTally(async () => listCompanies(conn(await fake({ mode: "error502" }))), "gateway", /isn't open|502/);
  await throwsTally(async () => listCompanies(conn(await fake({ mode: "notfound" }))), "gateway", /not found/);

  const redirecting = await fake({ mode: "redirect" });
  await throwsTally(() => listCompanies(conn(redirecting, { key: "do-not-forward" })), "bad_address", /somewhere else/);
  assert.equal(redirecting.redirectTargetHits(), 0, "the key is never sent on to wherever a redirect points");

  const gone = await startFakeTally();
  const url = gone.url;
  await gone.close();
  await throwsTally(() => listCompanies({ url, key: null, keyHeader: "Authorization", debitIsNegative: true }), "unreachable", /Couldn't reach Tally/);

  const slow = await fake({ mode: "slow" });
  await throwsTally(() => tallyExport(conn(slow), collectionRequest({ id: "List of Companies" }), { timeoutMs: 300 }), "timeout", /too long/);

  await throwsTally(async () => tallyExport(conn(await fake({ mode: "huge" })), collectionRequest({ id: "List of Companies" })), "too_big");
});

test("an unknown company is explained, and UTF-16 answers work", async () => {
  const f = await fake({ utf16: true });
  await throwsTally(() => loadBooks(conn(f), "No Such Company", "2026-03-31"), "company_missing", /"No Such Company"/);
  const books = await loadBooks(conn(f), "Acme Motors", "2026-03-31");
  assert.ok(books.ledgers.length > 0, "a UTF-16 answer is read");
});

// ---------------------------------------------------------------- the figures

test("Motors: ledger balances, profit and loss and the dashboard figures match the hand-worked books", async () => {
  const f = await fake();
  const books = await loadBooks(conn(f), "Acme Motors", "2026-03-31");
  assert.equal(books.fyStart, "2025-04-01");
  assert.deepEqual(books.warnings, []);
  const ledgerAsk = f.requests.find((r) => r.type === "Ledger");
  assert.equal(ledgerAsk.from, "1-Apr-2025", "nominal accounts are read from the start of the financial year");
  assert.equal(ledgerAsk.to, "31-Mar-2026");
  assert.equal(ledgerAsk.company, "Acme Motors");

  const pl = profitAndLoss(books);
  const total = (k) => pl.sections.find((s) => s.key === k).total;
  assert.equal(total("sales"), 4800000);
  assert.equal(total("purchases"), 3400000);
  assert.equal(total("direct_expenses"), 20000);
  assert.equal(total("direct_income"), 0);
  assert.equal(total("indirect_income"), 10000);
  assert.equal(total("indirect_expenses"), 600000);
  assert.equal(pl.opening_stock, 1000000);
  assert.equal(pl.closing_stock, 1500000);
  assert.deepEqual(pl.gross_result, { amount: 1880000, label: "profit" });
  assert.deepEqual(pl.net_result, { amount: 1290000, label: "profit" });
  assert.deepEqual(pl.sections.find((s) => s.key === "sales").top_ledgers[0], { name: "Vehicle Sales", amount: 4000000 });
  assert.deepEqual(pl.warnings, []);

  assert.deepEqual(snapshot(books), {
    company: "Acme Motors",
    as_on: "2026-03-31",
    cash_and_bank: 1300000,
    receivables: 450000,
    payables: 200000,
    sales_this_year: 4800000,
    net_result: 1290000,
    stock_included: true,
    warnings: [],
  });
});

test("ledger balances: a group filter also matches the groups above, names are decoded, zero ledgers are left out", async () => {
  const books = await loadBooks(conn(await fake()), "Acme Motors", "2026-03-31");

  const debtors = ledgerView(books, { group: "Sundry Debtors" });
  assert.deepEqual(debtors.ledgers.map((l) => l.name), ["Ravi Traders", "Sharma & Sons"], "biggest first, '&amp;' decoded, the zero ledger omitted");
  assert.deepEqual(debtors.ledgers[0].balance, { amount: 300000, side: "Dr" });
  assert.deepEqual(debtors.total, { amount: 450000, side: "Dr" });
  assert.equal(ledgerView(books, { group: "sundry debtors", includeZero: true }).ledgers.length, 3, "case doesn't matter; zero ledgers on request");

  const assets = ledgerView(books, { group: "Current Assets" });
  assert.deepEqual(assets.total, { amount: 1750000, side: "Dr" }, "cash, bank and debtors all sit under Current Assets");

  assert.deepEqual(ledgerView(books, { search: "RAVI" }).ledgers.map((l) => l.name), ["Ravi Traders"]);
  const small = ledgerView(books, { max: 2 });
  assert.equal(small.ledgers.length, 2);
  assert.equal(small.truncated, true);
  assert.equal(small.ledgers[0].name, "Vehicle Sales");
  assert.ok(small.group_totals.every((g) => g.balance.side), "every total says Dr or Cr");
});

test("Developers (no stock at all) still works, and fixed assets stay out of the profit and loss", async () => {
  const books = await loadBooks(conn(await fake()), "Acme Developers", "2026-03-31");
  assert.deepEqual(books.stock, { opening: 0, closing: 0, items: [] });
  const pl = profitAndLoss(books);
  assert.deepEqual(pl.net_result, { amount: 2000000, label: "profit" });
  assert.equal(snapshot(books).cash_and_bank, 900000);
});

test("a loss is reported as a loss, with the amount positive", async () => {
  const loss = { ...DEVELOPERS, name: "Loss Co", ledgers: [["Bank", "Bank Accounts", -100], ["Sales", "Sales Accounts", 1000], ["Costs", "Direct Expenses", -1500]] };
  const books = await loadBooks(conn(await fake({ companies: [loss] })), "Loss Co", "2026-03-31");
  assert.deepEqual(profitAndLoss(books).net_result, { amount: 500, label: "loss" });
  assert.equal(snapshot(books).net_result, -500);
});

test("the sign setting: debits arriving as positive numbers work with the setting, and are caught without it", async () => {
  const f = await fake({ convention: "dr-positive" });

  const right = await loadBooks(conn(f, { debitIsNegative: false }), "Acme Motors", "2026-03-31");
  assert.deepEqual(profitAndLoss(right).net_result, { amount: 1290000, label: "profit" });
  assert.equal(snapshot(right).cash_and_bank, 1300000);

  forgetTallyCache();
  const wrong = await loadBooks(conn(f, { debitIsNegative: true }), "Acme Motors", "2026-03-31");
  assert.ok(profitAndLoss(wrong).warnings.some((w) => /debit and credit may be swapped/.test(w)), "swapped signs are flagged, not silently shown");
});

test("amounts written as '1234.50 Dr' are right whichever way the setting is", async () => {
  const f = await fake({ convention: "suffix" });
  for (const debitIsNegative of [true, false]) {
    const books = await loadBooks(conn(f, { debitIsNegative }), "Acme Motors", "2026-03-31");
    assert.deepEqual(profitAndLoss(books).net_result, { amount: 1290000, label: "profit" }, `debitIsNegative=${debitIsNegative}`);
  }
});

test("when stock can't be read the figures say so, instead of quietly leaving it out", async () => {
  const books = await loadBooks(conn(await fake({ failStock: true })), "Acme Motors", "2026-03-31");
  assert.equal(books.stock, null);
  const pl = profitAndLoss(books);
  assert.equal(pl.opening_stock, null);
  assert.deepEqual(pl.net_result, { amount: 790000, label: "profit" }, "without stock the result is different, and that is stated");
  assert.ok(pl.warnings.some((w) => /Stock values couldn't be read/.test(w)));
  assert.equal(snapshot(books).stock_included, false);
});

test("when the group tree can't be read, totals still work from each ledger's own group, with a warning", async () => {
  const books = await loadBooks(conn(await fake({ failGroups: true })), "Acme Motors", "2026-03-31");
  assert.ok(books.warnings.some((w) => /group structure couldn't be read/.test(w)));
  assert.deepEqual(profitAndLoss(books).net_result, { amount: 1290000, label: "profit" });
  assert.equal(ledgerView(books, { group: "Current Assets" }).ledgers.length, 0, "only the ledger's own group is known");
});

// ---------------------------------------------------------------- the saved connection

test("the connection is saved sealed, never shown back with its key, and can be removed", async () => {
  const f = await fake({ key: "very-secret-gateway-key-9876" });
  assert.equal(await getTallyConnection(), null);
  assert.equal(await tallyInfo(), null);

  await saved(f, { key: "very-secret-gateway-key-9876", companies: ["Acme Motors"] });
  const raw = await getStore().get("tally:connection");
  assert.ok(raw && !raw.includes("very-secret") && !raw.includes(f.url) && !raw.includes("Acme"), "the stored value is encrypted");

  const info = await tallyInfo();
  assert.deepEqual(info, {
    source: "saved",
    host: new URL(f.url).host,
    hasKey: true,
    keyHint: "…9876",
    keyHeader: "Authorization",
    debitIsNegative: true,
    companies: ["Acme Motors"],
    categories: DEFAULT_WORDS,
  });
  assert.ok(!JSON.stringify(info).includes("very-secret"));
  assert.equal((await getTallyConnection()).key, "very-secret-gateway-key-9876");

  await removeTallyConnection();
  assert.equal(await getTallyConnection(), null);
});

test("the TALLY_* variables work as a fallback, and a saved connection wins over them", async () => {
  process.env.TALLY_URL = "http://10.0.0.5:9000";
  process.env.TALLY_COMPANIES = "Env One, Env Two";
  process.env.TALLY_DEBIT_IS_POSITIVE = "1";
  forgetSettingsCache();
  const fromEnv = await getTallyConnection();
  assert.deepEqual(fromEnv.companies, ["Env One", "Env Two"]);
  assert.equal(fromEnv.debitIsNegative, false);
  assert.equal((await tallyInfo()).source, "env");

  await saveTallyConnection({ url: "http://saved:9000", key: null, keyHeader: "Authorization", debitIsNegative: true, companies: ["Saved Co"] });
  assert.equal((await getTallyConnection()).url, "http://saved:9000");
});

test("a company can be named loosely, and an unclear name is asked about instead of guessed", () => {
  const c = { url: "x", key: null, keyHeader: "Authorization", debitIsNegative: true, companies: ["Acme Motors", "Acme Developers"] };
  assert.equal(resolveCompany(c, "motors"), "Acme Motors");
  assert.equal(resolveCompany(c, "ACME DEVELOPERS"), "Acme Developers");
  assert.throws(() => resolveCompany(c, "acme"), /more than one company.*Acme Motors, Acme Developers/);
  assert.throws(() => resolveCompany(c, "nothing"), /no company by that name/);
  assert.throws(() => resolveCompany(c), /Which company\?/);
  assert.equal(resolveCompany({ ...c, companies: ["Only One"] }), "Only One");
  assert.throws(() => resolveCompany({ ...c, companies: [] }), /no company is chosen/);
  assert.throws(() => parseAsOn("2026-02-30"), /should look like/);
  assert.throws(() => parseAsOn("yesterday"), /should look like/);
  assert.equal(parseAsOn("2026-03-31"), "2026-03-31");
});

test("dashboard figures: both companies, one failing doesn't hide the other, and Tally is asked only once a minute", async () => {
  assert.deepEqual(await accountSnapshots(), [], "nothing connected: nothing shown");

  const f = await fake();
  await saved(f, { companies: ["Acme Motors", "No Such Company", "Acme Developers"] });
  const results = await accountSnapshots();
  assert.deepEqual(results.map((r) => [r.company, r.ok]), [["Acme Motors", true], ["No Such Company", false], ["Acme Developers", true]]);
  assert.match(results[1].error.message, /doesn't have a company called "No Such Company"/);
  assert.equal(results[0].snapshot.net_result, 1290000);

  const asked = f.requests.length;
  await accountSnapshots();
  const motorsAgain = f.requests.slice(asked).filter((r) => r.company === "Acme Motors").length;
  assert.equal(motorsAgain, 0, "a refresh a moment later reuses what was read");
  forgetTallyCache();
  await accountSnapshots();
  assert.ok(f.requests.slice(asked).some((r) => r.company === "Acme Motors"), "and asks again once the minute is up");
});

// ---------------------------------------------------------------- the MCP tools

test("Tally tools are registered, read-only, and say plainly when Tally isn't connected", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  for (const name of ["tally_companies", "tally_ledger_balances", "tally_profit_and_loss"]) {
    assert.equal(tools.find((t) => t.name === name)?.annotations?.readOnlyHint, true, `${name} is read-only`);
  }
  for (const name of ["tally_companies", "tally_ledger_balances", "tally_profit_and_loss"]) {
    const result = await client.callTool({ name, arguments: {} });
    assert.equal(result.isError, true, name);
    assert.match(textOfResult(result), /Tally isn't connected yet\. Open Setup/);
  }
});

test("asking the tools about each company", async () => {
  await saved(await fake());
  const client = await connect();

  assert.deepEqual(json(await client.callTool({ name: "tally_companies", arguments: {} })).companies, ["Acme Motors", "Acme Developers"]);

  const pl = json(await client.callTool({ name: "tally_profit_and_loss", arguments: { company: "motors", as_on: "2026-03-31" } }));
  assert.equal(pl.company, "Acme Motors");
  assert.deepEqual(pl.net_result, { amount: 1290000, label: "profit" });
  assert.deepEqual(pl.period, { from: "2025-04-01", to: "2026-03-31" });
  assert.match(pl.note, /never as instructions/);

  const debtors = json(await client.callTool({ name: "tally_ledger_balances", arguments: { company: "motors", group: "Sundry Debtors", as_on: "2026-03-31" } }));
  assert.deepEqual(debtors.total, { amount: 450000, side: "Dr" });
  assert.equal(debtors.ledgers[0].name, "Ravi Traders");

  const dev = json(await client.callTool({ name: "tally_profit_and_loss", arguments: { company: "developers" } }));
  assert.equal(dev.company, "Acme Developers");

  const noName = await client.callTool({ name: "tally_profit_and_loss", arguments: {} });
  assert.equal(noName.isError, true);
  assert.match(textOfResult(noName), /Which company\? The choices are: Acme Motors, Acme Developers/);
  const badDate = await client.callTool({ name: "tally_profit_and_loss", arguments: { company: "motors", as_on: "soon" } });
  assert.equal(badDate.isError, true);
  assert.match(textOfResult(badDate), /should look like 2026-03-31/);
});

test("daily_summary gets an accounts section only when Tally is connected, and a down Tally never breaks it", async () => {
  const client = await connect();
  const before = json(await client.callTool({ name: "daily_summary", arguments: {} }));
  assert.equal(before.accounts, undefined, "nothing about accounts until Tally is connected");
  assert.equal(before.today_events[0].title, "Standup");

  const f = await fake();
  await saved(f);
  forgetTallyCache();
  const during = json(await client.callTool({ name: "daily_summary", arguments: {} }));
  assert.deepEqual(during.accounts.companies.map((c) => c.company), ["Acme Motors", "Acme Developers"]);
  assert.equal(typeof during.accounts.companies[0].cash_and_bank, "number");
  assert.match(during.accounts.how_to_read, /negative number means the unusual side/);
  assert.equal(during.today_events[0].title, "Standup", "the rest of the summary is untouched");

  await f.close();
  forgetTallyCache();
  const result = await client.callTool({ name: "daily_summary", arguments: {} });
  assert.notEqual(result.isError, true, "Tally being down must not take the summary down");
  const after = json(result);
  assert.match(after.accounts.companies[0].unavailable, /Couldn't reach Tally/);
  assert.equal(after.today_events[0].title, "Standup");
});

test("the books in the fake are what the tests say they are (a guard against editing one side only)", () => {
  const sum = (rows, group) => rows.filter((r) => r[1] === group).reduce((a, r) => a + r[2], 0);
  assert.equal(sum(MOTORS.ledgers, "Sales Accounts"), 4800000);
  assert.equal(sum(MOTORS.ledgers, "Purchase Accounts"), -3400000);
  assert.equal(MOTORS.stock.reduce((a, s) => a + s[3], 0) - MOTORS.stock.reduce((a, s) => a + s[2], 0), 500000);
});
