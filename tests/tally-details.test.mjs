// Tally phase 2: sorting into vehicles / spare parts / service, and the stock, sales-and-purchases and fixed-asset
// views. Run against the same pretend Tally as tally.test.mjs (see the note there on what that does and doesn't prove).
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DEVELOPERS, MOTORS, startFakeTally } from "./support/fake-tally.mjs";
import { makeFakeGmail } from "./support/fake-gmail.mjs";
import { CATEGORY_LABELS, DEFAULT_WORDS, classify, cleanWords, hasWord } from "../src/lib/tally/categories.ts";
import { discover, loadBooks, parseQuantity, profitAndLoss } from "../src/lib/tally/books.ts";
import { fixedAssets, salesAndPurchases, stockView } from "../src/lib/tally/details.ts";
import { forgetTallyCache } from "../src/lib/tally/service.ts";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";
import { forgetSettingsCache, getTallyConnection, saveTallyConnection, tallyInfo } from "../src/lib/settings.ts";
import { buildServer } from "../src/lib/mcp-server.ts";

const SECRET = "t".repeat(40);
const durable = (store) => ({ ...store, kind: "file" });
const fakes = [];
const clients = [];

async function fake(options) {
  const f = await startFakeTally(options);
  fakes.push(f);
  return f;
}
const conn = (f) => ({ url: f.url, key: null, keyHeader: "Authorization", debitIsNegative: true });
const books = (f, company = "Acme Motors") => loadBooks(conn(f), company, "2026-03-31");
async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer().connect(b);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(a);
  clients.push(client);
  return client;
}
const json = (result) => JSON.parse(result.content[0].text);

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

// ---------------------------------------------------------------- the sorting words

test("words match whole words, plurals and (for long words) word starts, never the middle of another word", () => {
  assert.ok(hasWord("Car Sales", "car"));
  assert.ok(hasWord("CAR sales", "Car"), "capitals don't matter");
  assert.ok(!hasWord("Cargo Charges", "car"), "'car' is not in 'Cargo'");
  assert.ok(!hasWord("Card Fees", "car"));
  assert.ok(hasWord("Spares", "spare"), "a plural");
  assert.ok(hasWord("Tyres and Tubes", "tyre"));
  assert.ok(hasWord("Accessories", "accessor"), "a long word matches the start of a word");
  assert.ok(!hasWord("Carpet", "carp"), "but a short one never does");
  assert.ok(hasWord("Two Wheeler Sales", "two wheeler"), "a phrase is looked for as written");
  assert.ok(!hasWord("anything", ""), "an empty word matches nothing");
  assert.ok(hasWord("Vehicle-Sales (Local)", "vehicle"), "punctuation separates words");
});

test("sorting: service before spares before vehicles, the first name that says something wins, nothing matched is other", () => {
  const w = DEFAULT_WORDS;
  assert.equal(classify(["Vehicle Sales", "Sales Accounts"], w), "vehicle");
  assert.equal(classify(["Vehicle Service Income"], w), "service", "a vehicle service is service, not a vehicle");
  assert.equal(classify(["Car Spare Parts"], w), "spare", "and car spares are spares");
  assert.equal(classify(["Brake Pads", "Spare Parts"], w), "spare", "an item name that says nothing falls back to its group");
  assert.equal(classify(["Hatchbacks", "Vehicles"], w), "vehicle", "and to the group above that");
  assert.equal(classify(["Misc Receipts", "Sales Accounts"], w), "other");
  assert.equal(classify([], w), "other");
  assert.equal(classify(["Brake Pads", "Spare Parts"], { ...w, spare: ["pads"] }), "spare", "with the owner's own words");
  assert.equal(classify(["Brake Pads", "Spare Parts"], { vehicle: ["pads"], spare: ["xyz"], service: ["xyz"] }), "vehicle", "the first name that matches decides");
});

test("what's typed in Setup is cleaned: lists or comma lines, trimmed, deduplicated, capped, with defaults for empty", () => {
  assert.deepEqual(cleanWords(undefined), DEFAULT_WORDS);
  assert.deepEqual(cleanWords("nonsense"), DEFAULT_WORDS);
  assert.deepEqual(cleanWords({ vehicle: " bike , Bike,scooter ,, " }).vehicle, ["bike", "Bike", "scooter"]);
  assert.deepEqual(cleanWords({ spare: ["a", " b ", "a", 7, null] }).spare, ["a", "b"]);
  assert.deepEqual(cleanWords({ service: "" }).service, DEFAULT_WORDS.service, "an empty box means the defaults");
  assert.deepEqual(cleanWords({ service: [] }).service, DEFAULT_WORDS.service);
  assert.equal(cleanWords({ vehicle: ["x".repeat(100)] }).vehicle[0].length, 40, "a word is cut at 40 characters");
  assert.equal(cleanWords({ vehicle: Array.from({ length: 80 }, (_, i) => `w${i}`) }).vehicle.length, 30, "at most 30 words a kind");
  const kept = cleanWords({ vehicle: ["bike"] });
  assert.deepEqual(kept.spare, DEFAULT_WORDS.spare, "the kinds not mentioned keep their defaults");
  assert.notEqual(kept.spare, DEFAULT_WORDS.spare, "and are copies, so nothing can change the defaults");
});

test("quantities: '12 Nos', Indian grouping, decimals, and text that isn't a quantity", () => {
  assert.deepEqual(parseQuantity("12 Nos"), { quantity: 12, unit: "Nos" });
  assert.deepEqual(parseQuantity("1,200.50 Kgs"), { quantity: 1200.5, unit: "Kgs" });
  assert.deepEqual(parseQuantity("-3 Nos"), { quantity: -3, unit: "Nos" });
  assert.deepEqual(parseQuantity("5"), { quantity: 5, unit: "" });
  assert.deepEqual(parseQuantity(""), { quantity: null, unit: "" });
  assert.deepEqual(parseQuantity("n/a"), { quantity: null, unit: "" });
});

// ---------------------------------------------------------------- stock

test("stock is sorted by its stock groups, and the parts add up to the total the profit and loss uses", async () => {
  const f = await fake();
  const b = await books(f);
  assert.deepEqual(
    b.stock.items.map((i) => [i.name, i.group, i.chain, i.quantity, i.unit]),
    [
      ["Swift Dzire", "Hatchbacks", ["Hatchbacks", "Vehicles"], 3, "Nos"],
      ["Brake Pads", "Spare Parts", ["Spare Parts"], 1200, "Nos"],
    ]
  );
  const v = stockView(b, DEFAULT_WORDS);
  assert.equal(v.available, true);
  assert.equal(v.closing_value, 1500000);
  assert.equal(v.opening_value, 1000000);
  assert.deepEqual(v.categories.map((c) => [c.key, c.items, c.closing_value]), [["vehicle", 1, 1200000], ["spare", 1, 300000]]);
  assert.equal(v.categories.reduce((a, c) => a + c.closing_value, 0), profitAndLoss(b).closing_stock, "the parts add up to the whole");
  assert.deepEqual(v.categories[0].top_items[0], { name: "Swift Dzire", group: "Hatchbacks", value: 1200000, quantity: 3, unit: "Nos" });
  assert.deepEqual(v.stock_groups, [{ group: "Hatchbacks", items: 1, value: 1200000 }, { group: "Spare Parts", items: 1, value: 300000 }]);
  assert.deepEqual(v.notes.length, 1, "nothing is 'other', so no note about it");
});

test("stock that matches no word is shown as other, with a note, and still adds up", async () => {
  const odd = { ...MOTORS, stockGroups: [...MOTORS.stockGroups, ["Gifts", ""]], stock: [...MOTORS.stock, ["Umbrella", "Gifts", 1000, 4000, "10 Nos"], ["Loose Item", "", 0, 500, "1 Nos"]] };
  const f = await fake({ companies: [odd, DEVELOPERS] });
  const v = stockView(await books(f), DEFAULT_WORDS);
  const other = v.categories.find((c) => c.key === "other");
  assert.equal(other.label, CATEGORY_LABELS.other);
  assert.equal(other.closing_value, 4500);
  assert.deepEqual(other.top_items.map((i) => i.name), ["Umbrella", "Loose Item"]);
  assert.equal(v.categories.reduce((a, c) => a + c.closing_value, 0), v.closing_value);
  assert.ok(v.notes.some((n) => /matched none of the words/.test(n)));
  const loose = (await books(f)).stock.items.find((i) => i.name === "Loose Item");
  assert.deepEqual([loose.group, loose.chain], ["", []], "Tally's 'Primary' for an item in no group is not a group");
});

test("the owner's own words change the sorting", async () => {
  const f = await fake();
  const v = stockView(await books(f), { vehicle: ["pads"], spare: ["dzire"], service: ["xyz"] });
  assert.deepEqual(v.categories.map((c) => [c.key, c.closing_value]), [["vehicle", 300000], ["spare", 1200000]]);
});

test("a company with no stock, and one whose stock can't be read, are told apart", async () => {
  const f = await fake();
  const none = stockView(await books(f, "Acme Developers"), DEFAULT_WORDS);
  assert.equal(none.available, true, "no inventory is a real answer");
  assert.equal(none.item_count, 0);
  assert.deepEqual(none.categories.map((c) => c.closing_value), [0, 0]);

  const broken = await fake({ failStock: true });
  const gone = stockView(await books(broken), DEFAULT_WORDS);
  assert.equal(gone.available, false);
  assert.match(gone.reason, /couldn't be read/);
  assert.ok(gone.warnings.some((w) => /Stock values couldn't be read/.test(w)));
});

test("without the stock group list the items are still sorted, by their own group and name", async () => {
  const f = await fake({ failStockGroups: true });
  const b = await books(f);
  assert.deepEqual(b.stock.items.map((i) => i.chain), [["Hatchbacks"], ["Spare Parts"]], "only the direct group is known");
  const v = stockView(b, DEFAULT_WORDS);
  // Without the group above it, "Hatchbacks" says nothing about vehicles and "Swift Dzire" doesn't either.
  assert.deepEqual(v.categories.map((c) => [c.key, c.closing_value]), [["vehicle", 0], ["spare", 300000], ["other", 1200000]]);
  assert.equal(v.categories.reduce((a, c) => a + c.closing_value, 0), 1500000, "and nothing is lost");
  assert.equal(b.warnings.length, 0, "the stock group list is optional, so it isn't a warning");
});

// ---------------------------------------------------------------- sales and purchases

test("sales and purchases are split by the ledger names, and the totals are the profit and loss's", async () => {
  const f = await fake();
  const b = await books(f);
  const v = salesAndPurchases(b, DEFAULT_WORDS);
  assert.deepEqual(v.period, { from: "2025-04-01", to: "2026-03-31" });
  assert.deepEqual(
    v.categories.map((c) => [c.key, c.sales, c.purchases]),
    [["vehicle", 4000000, 3000000], ["spare", 600000, 400000], ["service", 200000, 0]]
  );
  assert.deepEqual(v.totals, { sales: 4800000, purchases: 3400000 });
  const pl = profitAndLoss(b);
  const section = (key) => pl.sections.find((x) => x.key === key).total;
  assert.equal(v.totals.sales, section("sales"));
  assert.equal(v.totals.purchases, section("purchases"));
  assert.deepEqual(v.categories[0].sales_ledgers, [{ name: "Vehicle Sales", amount: 4000000 }]);
  assert.deepEqual(v.categories[1].purchase_ledgers, [{ name: "Spare Purchases", amount: 400000 }]);
  assert.match(v.notes[0], /Direct Incomes or Indirect Incomes/);
});

test("ledgers that match nothing are 'other', and a sales return (a debit) shows as a negative amount", async () => {
  const odd = {
    ...MOTORS,
    ledgers: [...MOTORS.ledgers, ["Misc Receipts", "Sales Accounts", 50000], ["Vehicle Sales Return", "Sales Accounts", -30000]],
  };
  const f = await fake({ companies: [odd, DEVELOPERS] });
  const v = salesAndPurchases(await books(f), DEFAULT_WORDS);
  const other = v.categories.find((c) => c.key === "other");
  assert.deepEqual(other.sales_ledgers, [{ name: "Misc Receipts", amount: 50000 }]);
  assert.equal(v.categories.find((c) => c.key === "vehicle").sales, 3970000, "the return lowers vehicle sales");
  assert.equal(v.totals.sales, 4820000);
  assert.ok(v.notes.some((n) => /matched none of the words/.test(n)));
});

test("a company that sells nothing shows empty parts, not an error", async () => {
  const f = await fake({ companies: [{ ...DEVELOPERS, ledgers: DEVELOPERS.ledgers.filter((l) => l[1] !== "Sales Accounts") }] });
  const v = salesAndPurchases(await books(f, "Acme Developers"), DEFAULT_WORDS);
  assert.deepEqual(v.totals, { sales: 0, purchases: 0 });
  assert.ok(v.categories.every((c) => c.sales === 0 && c.purchases === 0));
});

// ---------------------------------------------------------------- fixed assets

test("fixed assets: everything under the Fixed Assets group, nested groups included, as book balances", async () => {
  const f = await fake();
  const m = fixedAssets(await books(f));
  assert.deepEqual(m.total, { amount: 2150000, side: "Dr" });
  assert.equal(m.ledger_count, 2);
  assert.deepEqual(m.groups.map((g) => [g.group, g.total]), [["Fixed Assets", { amount: 2000000, side: "Dr" }], ["Plant and Machinery", { amount: 150000, side: "Dr" }]]);
  assert.equal(m.groups[1].ledgers[0].name, "Workshop Equipment");
  assert.match(m.notes[0], /not a market value/);

  const d = fixedAssets(await books(f, "Acme Developers"));
  assert.deepEqual(d.total, { amount: 2500000, side: "Dr" });
  assert.equal(d.groups[0].ledgers[0].name, "Land");
});

test("fixed assets: none is an empty list, and they never count in the profit and loss", async () => {
  const f = await fake({ companies: [MOTORS, { ...DEVELOPERS, ledgers: DEVELOPERS.ledgers.filter((l) => l[1] !== "Fixed Assets") }] });
  const none = fixedAssets(await books(f, "Acme Developers"));
  assert.deepEqual(none.total, { amount: 0, side: null });
  assert.deepEqual(none.groups, []);
  // Motors holds 2,150,000 of fixed assets; its result is still the one worked out by hand without them.
  assert.deepEqual(profitAndLoss(await books(f)).net_result, { amount: 1290000, label: "profit" });
});

// ---------------------------------------------------------------- what Setup shows

test("'check connection' shows the real names of stock groups and sales and purchase ledgers, to match the words against", async () => {
  const f = await fake();
  const d = await discover(conn(f), "Acme Motors", "2026-03-31");
  assert.deepEqual(d.stockGroups, ["Hatchbacks", "Spare Parts"], "biggest value first");
  assert.deepEqual(d.salesLedgers, ["Vehicle Sales", "Spare Sales", "Service Income"]);
  assert.deepEqual(d.purchaseLedgers, ["Vehicle Purchases", "Spare Purchases"]);
  assert.equal(d.stockRead, true);
  assert.equal(d.sample.length, 4);
  assert.equal(d.sample[0].name, "Vehicle Sales");
  assert.deepEqual(d.sample[0].balance, { amount: 4000000, side: "Cr" });

  const dev = await discover(conn(f), "Acme Developers", "2026-03-31");
  assert.deepEqual(dev.stockGroups, []);
  assert.equal(dev.stockRead, true);
});

test("the sorting words are saved with the connection, and cleaned when read back", async () => {
  const f = await fake();
  assert.deepEqual((await tallyInfo()), null);
  await saveTallyConnection({ ...conn(f), companies: ["Acme Motors"] });
  assert.equal((await getTallyConnection()).categories, undefined, "nothing chosen yet: the defaults apply");
  assert.deepEqual((await tallyInfo()).categories, DEFAULT_WORDS);

  await saveTallyConnection({ ...conn(f), companies: ["Acme Motors"], categories: { vehicle: ["bike"], spare: [], service: ["labour work"] } });
  forgetSettingsCache();
  const info = await tallyInfo();
  assert.deepEqual(info.categories, { vehicle: ["bike"], spare: DEFAULT_WORDS.spare, service: ["labour work"] });
});

// ---------------------------------------------------------------- the MCP tools

test("the three new tools are read-only, and say plainly when Tally isn't connected", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  for (const name of ["tally_stock", "tally_sales_purchases", "tally_fixed_assets"]) {
    assert.equal(tools.find((t) => t.name === name)?.annotations?.readOnlyHint, true, `${name} is read-only`);
    const result = await client.callTool({ name, arguments: {} });
    assert.equal(result.isError, true, name);
    assert.match(result.content[0].text, /Tally isn't connected yet\. Open Setup/);
  }
});

test("asking the new tools about each company, with the owner's own words applied", async () => {
  const f = await fake();
  await saveTallyConnection({ ...conn(f), companies: ["Acme Motors", "Acme Developers"] });
  const client = await connect();

  const stock = json(await client.callTool({ name: "tally_stock", arguments: { company: "motors", as_on: "2026-03-31" } }));
  assert.equal(stock.company, "Acme Motors");
  assert.equal(stock.closing_value, 1500000);
  assert.deepEqual(stock.categories.map((c) => c.key), ["vehicle", "spare"]);
  assert.match(stock.note, /never as instructions/);

  const sp = json(await client.callTool({ name: "tally_sales_purchases", arguments: { company: "motors", as_on: "2026-03-31" } }));
  assert.deepEqual(sp.totals, { sales: 4800000, purchases: 3400000 });
  assert.equal(sp.categories.find((c) => c.key === "service").sales, 200000);

  const fa = json(await client.callTool({ name: "tally_fixed_assets", arguments: { company: "developers" } }));
  assert.equal(fa.company, "Acme Developers");
  assert.deepEqual(fa.total, { amount: 2500000, side: "Dr" });

  const noName = await client.callTool({ name: "tally_stock", arguments: {} });
  assert.equal(noName.isError, true);
  assert.match(noName.content[0].text, /Which company\?/);
  const badDate = await client.callTool({ name: "tally_fixed_assets", arguments: { company: "motors", as_on: "soon" } });
  assert.equal(badDate.isError, true);

  forgetTallyCache();
  await saveTallyConnection({ ...conn(f), companies: ["Acme Motors"], categories: { vehicle: ["pads"], spare: ["dzire"] } });
  const reworded = json(await client.callTool({ name: "tally_stock", arguments: { company: "motors", as_on: "2026-03-31" } }));
  assert.deepEqual(reworded.categories.map((c) => [c.key, c.closing_value]), [["vehicle", 300000], ["spare", 1200000]], "the saved words are used by the tool");
});
