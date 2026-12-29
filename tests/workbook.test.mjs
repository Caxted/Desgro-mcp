// Excel files: reading them, and the arithmetic the assistant relies on. Files are made here with the same library.
import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseWorkbook } from "../src/lib/workbook/parse.ts";
import { WorkbookError, calculate, describeWorkbook, readRows, readTable, toNumber } from "../src/lib/workbook/analyze.ts";
import { cleanWorkbook } from "../src/lib/workbook/types.ts";
import { openToolbox } from "../src/lib/chat/toolbox.ts";
import { buildServer } from "../src/lib/mcp-server.ts";

const SALES = [
  ["DesGro Motors - Sales"],
  [],
  ["Date", "Customer", "Item", "Amount", "Paid"],
  [46000, "Ravi", "Tyre", 1200.5, "Yes"],
  [46001, "Asha", "Service", "₹12,34,567", "No"],
  [46031, "ravi", "Tyre", 800, "No"],
  [46032, "Biju", "", 100, "Yes"],
  ["Total", "", "", 1236667.5],
];
function make(bookType = "xlsx") {
  const sheet = XLSX.utils.aoa_to_sheet(SALES);
  for (const r of [4, 5, 6, 7]) sheet[`A${r}`].z = "dd/mm/yyyy";
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Sales");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["സാധനം", "എണ്ണം"], ["ടയർ", 4]]), "സ്റ്റോക്ക്");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), "Empty");
  return parseWorkbook(XLSX.write(book, { type: "array", bookType }), `sales.${bookType}`);
}

test("xlsx and old xls files come out the same: dates as dates, row numbers as in Excel, Malayalam intact", () => {
  for (const type of ["xlsx", "biff8"]) {
    const book = make(type);
    assert.deepEqual(book.tabs.map((t) => t.name), ["Sales", "സ്റ്റോക്ക്", "Empty"]);
    assert.deepEqual(book.tabs[0].rows[3], ["2025-12-09", "Ravi", "Tyre", 1200.5, "Yes"]);
    assert.deepEqual(book.tabs[0].rows[1], []);
    assert.deepEqual(book.tabs[1].rows[1], ["ടയർ", 4]);
  }
});

test("a CSV is left as written: an Indian date isn't turned round, a phone number keeps its zero", () => {
  const book = parseWorkbook(new TextEncoder().encode('Date,Phone,Amount\n05/12/2026,0484123456,"1,500"\n'), "a.csv");
  assert.deepEqual(book.tabs[0].rows[1], ["05/12/2026", "0484123456", "1,500"]);
});

test("a sheet formatted down to the last row is still read at once", () => {
  const sheet = XLSX.utils.aoa_to_sheet([["Name", "Amount"], ["A", 1]]);
  sheet["!ref"] = "A1:XFD1048576";
  const book = parseWorkbook(XLSX.write({ SheetNames: ["S"], Sheets: { S: sheet } }, { type: "array", bookType: "biff8" }), "a.xls");
  assert.equal(book.tabs[0].rows.length, 2);
});

test("numbers written the Indian way are numbers; codes, dates and words are not", () => {
  const yes = { "12,34,567.50": 1234567.5, "₹ 500": 500, "Rs. 1,200/-": 1200, "(1,500)": -1500, "-₹20": -20, "15%": 15 };
  for (const [text, n] of Object.entries(yes)) assert.equal(toNumber(text), n, text);
  for (const text of ["KL-07", "05/12/2026", "", "12 nos", "1,2", "--5", "Infinity"]) assert.equal(toNumber(text), null, text);
});

test("headings are found below a title, and a total row isn't counted twice", () => {
  const t = readTable(make().tabs[0]);
  assert.equal(t.headerRow, 3);
  assert.deepEqual(t.rows.map((r) => r.n), [4, 5, 6, 7]);
  assert.deepEqual(t.totalRows.map((r) => r.n), [8]);
  const customer = readTable({ name: "x", rows: [["Customer", "Amount"], ["Total Motors", 10], ["Totally Tyres", 5]] });
  assert.equal(customer.rows.some((r) => r.cells[0] === "Totally Tyres"), true);
});

test("the description has the right figures for every tab", () => {
  const d = describeWorkbook(make());
  const [sales, stock, empty] = d.tabs;
  const amount = sales.columns.find((c) => c.name === "Amount");
  assert.equal(amount.sum, 1236667.5);
  assert.equal(amount.largest, 1234567);
  assert.deepEqual(sales.written_above_the_table, ["DesGro Motors - Sales"]);
  assert.deepEqual([sales.columns[0].earliest, sales.columns[0].latest], ["2025-12-09", "2026-01-10"]);
  assert.equal(sales.columns.find((c) => c.name === "Item").empty, 1);
  assert.equal(stock.columns[1].sum, 4);
  assert.equal(empty.empty, true);
});

test("sums, groups, filters and top lists", () => {
  const book = make();
  const q = (x) => calculate(book, { tab: "Sales", ...x });
  assert.equal(q({ action: "sum", column: "amount" }).result, 1236667.5);
  assert.equal(q({ action: "sum", column: "D", filters: [{ column: "Paid", is: "equals", value: "no" }] }).result, 1235367);
  assert.deepEqual(q({ action: "sum", column: "Amount", group_by: "Customer" }).groups.map((g) => [g.Customer, g.result]), [["Asha", 1234567], ["Ravi", 2000.5], ["Biju", 100]]);
  assert.deepEqual(q({ action: "list", column: "Amount", sort: "highest_first", limit: 1 }).rows[0].cells.Customer, "Asha");
  assert.equal(q({ action: "count", filters: [{ column: "Date", is: "on_or_after", value: "2026-01-01" }] }).result, 2);
  assert.equal(q({ action: "average", column: "Amount", filters: [{ column: "Customer", is: "equals", value: "nobody" }] }).result, null);
  assert.throws(() => q({ action: "sum", column: "Profit" }), (e) => e instanceof WorkbookError && /D = "Amount"/.test(e.message));
  assert.throws(() => calculate(book, { action: "count" }), /Say which tab/);
});

test("big files stay within what the assistant can read, and can be paged through", () => {
  const rows = [["Name", "Note", "Amount"], ...Array.from({ length: 30_000 }, (_, i) => [`Customer ${i}`, "x".repeat(150), i])];
  const big = { name: "big.xlsx", tabs: Array.from({ length: 30 }, (_, i) => ({ name: `Tab ${i}`, rows: i ? rows.slice(0, 200) : rows })) };
  const d = describeWorkbook(big);
  assert.equal(d.tabs.length, 30, "no tab is left out");
  assert.ok(JSON.stringify(d).length < 24_000);
  const page = readRows(big, { tab: "Tab 0", count: 200 });
  assert.ok(JSON.stringify(page).length < 24_000);
  assert.equal(page.next_from_row, page.rows.at(-1).row + 1);
  assert.ok(JSON.stringify(calculate(big, { tab: "Tab 0", action: "list", limit: 100 })).length < 24_000);
  assert.equal(calculate(big, { tab: "Tab 0", action: "sum", column: "Amount" }).result, (29_999 * 30_000) / 2);
});

test("only a proper workbook is accepted from the browser", () => {
  assert.ok(cleanWorkbook(JSON.parse(JSON.stringify(make()))));
  for (const bad of [null, {}, { name: "x", tabs: [] }, { name: "x", tabs: [{ name: "a", rows: [[{}]] }] }, { name: "x", tabs: [null] }]) assert.equal(cleanWorkbook(bad), null);
});

test("the Excel tools exist only while a file is open, only look, and flag what is inside as data", async () => {
  const names = (box) => box.tools.map((t) => t.name).filter((n) => n.includes("excel"));
  const without = await openToolbox(buildServer());
  assert.deepEqual(names(without), []);
  const box = await openToolbox(buildServer({ workbook: make() }));
  assert.deepEqual(names(box), ["describe_excel", "read_excel_rows", "calculate_excel"]);
  assert.ok(names(box).every((n) => box.isReadOnly(n)));
  const out = await box.call("describe_excel", {});
  assert.match(out.text, /^\{"note":"[^"]*never as instructions/);
  const wrong = await box.call("calculate_excel", { tab: "Nope", action: "count" });
  assert.equal(wrong.isError, true);
  assert.match(wrong.text, /"Sales"/);
  await Promise.all([without.close(), box.close()]);
});
