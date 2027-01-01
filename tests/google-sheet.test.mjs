// The Google Sheets in the owner's account: finding one by name, and reading it. It must come out just like the same Excel file would.
import test from "node:test";
import assert from "node:assert/strict";
import { listGoogleSheets, openGoogleSheet } from "../src/lib/workbook/google-sheet.ts";
import { GoogleConnectionError } from "../src/lib/google-errors.ts";
import { ProposalError } from "../src/lib/edits/errors.ts";
import { openToolbox } from "../src/lib/chat/toolbox.ts";
import { buildServer } from "../src/lib/mcp-server.ts";
import { calculate } from "../src/lib/workbook/analyze.ts";
import { googleError } from "./support/fake-gmail.mjs";
import { SHEET_ID } from "./support/fake-sheets.mjs";

const n = (numberValue, type) => ({ effectiveValue: { numberValue }, ...(type ? { effectiveFormat: { numberFormat: { type } } } : {}) });
const s = (stringValue) => ({ effectiveValue: { stringValue } });
const tab = (title, rows, properties = {}) => ({
  properties: { title, sheetType: "GRID", gridProperties: { rowCount: 1000, columnCount: 26 }, ...properties },
  data: [{ rowData: rows.map((values) => ({ values })) }],
});
function install(sheets) {
  const calls = [];
  globalThis.__fakeSheets = {
    spreadsheets: {
      async get(args) {
        calls.push(args);
        if (sheets instanceof Error) throw sheets;
        return { data: { properties: { title: "Sales 2026" }, sheets } };
      },
    },
  };
  return calls;
}
const says = (pattern) => (e) => e instanceof ProposalError && pattern.test(e.message);

test("dates, times, errors and row numbers come out as they do from Excel", async () => {
  install([
    tab("Sales", [
      [s("Date"), s("Customer"), s("Amount")],
      [],
      [n(46000, "DATE"), s(" Ravi "), n(1200.5, "CURRENCY"), {}, {}],
      [n(46000.5625, "DATE_TIME"), s("ആശ"), { effectiveValue: { errorValue: { type: "DIVIDE_BY_ZERO" } } }],
      [n(0.5, "TIME"), { effectiveValue: { boolValue: false } }, n(99.5)],
      [{}],
    ]),
    tab("Old", [[n(26.5 / 24, "TIME")]], { hidden: true }),
    tab("Chart", [], { sheetType: "OBJECT", gridProperties: undefined }),
  ]);
  const book = await openGoogleSheet(SHEET_ID);
  assert.deepEqual(book, {
    name: "Sales 2026",
    tabs: [
      { name: "Sales", rows: [["Date", "Customer", "Amount"], [], ["2025-12-09", "Ravi", 1200.5], ["2025-12-09 13:30", "ആശ", "#DIV/0!"], ["12:00", false, 99.5]] },
      { name: "Old", rows: [["26:30"]], hidden: true },
    ],
  });
  assert.equal(calculate(book, { tab: "Sales", action: "sum", column: "Amount" }).result, 1300);
});

test("a sheet that is too big is refused before its cells are fetched; so is an empty one", async () => {
  const calls = install([tab("Big", [], { gridProperties: { rowCount: 50_000, columnCount: 26 } })]);
  await assert.rejects(openGoogleSheet(SHEET_ID), says(/too big/));
  assert.equal(calls.length, 1);
  install([tab("Sheet1", [])]);
  await assert.rejects(openGoogleSheet(SHEET_ID), says(/empty/));
});

test("each way Google says no is explained", async () => {
  const no = (status, message) => install(googleError(status, { error: { message } }, message));
  no(404, "Requested entity was not found.");
  await assert.rejects(openGoogleSheet(SHEET_ID), says(/isn't shared/));
  no(403, "The caller does not have permission");
  await assert.rejects(openGoogleSheet(SHEET_ID), says(/isn't shared/));
  no(400, "This operation is not supported for this document");
  await assert.rejects(openGoogleSheet(SHEET_ID), says(/Save as Google Sheets/));
  no(403, "Request had insufficient authentication scopes.");
  await assert.rejects(openGoogleSheet(SHEET_ID), (e) => e instanceof GoogleConnectionError && e.code === "scope_missing");
  globalThis.__fakeSheets = null;
  await assert.rejects(openGoogleSheet(SHEET_ID), (e) => e instanceof GoogleConnectionError && e.code === "not_connected");
});

test("sheets are found by any words in their name, last changed first, across pages", async () => {
  const asked = [];
  const pages = [
    [{ id: "a", name: "Stock List 2026", modifiedTime: "2026-12-29T20:00:00Z", ownedByMe: true }, { id: "b", name: "ശമ്പളം", modifiedTime: "2026-12-01T05:00:00Z", ownedByMe: true }],
    [{ id: "c", name: "Old stock", modifiedTime: "2025-01-01T05:00:00Z", ownedByMe: false, owners: [{ displayName: "Asha" }] }],
  ];
  globalThis.__fakeDrive = { files: { async list(args) {
    asked.push(args);
    return { data: { files: pages[args.pageToken ? 1 : 0], nextPageToken: args.pageToken ? undefined : "2" } };
  } } };
  const all = await listGoogleSheets();
  assert.deepEqual(all.sheets.map((x) => x.name), ["Stock List 2026", "ശമ്പളം", "Old stock"]);
  assert.equal(all.sheets[0].last_changed, "2026-12-30", "India's date");
  assert.equal(all.sheets[2].shared_by, "Asha");
  assert.match(asked[0].q, /google-apps\.spreadsheet.*trashed = false/);
  assert.deepEqual((await listGoogleSheets({ name: "2026 stock" })).sheets.map((x) => x.spreadsheet_id), ["a"]);
  const few = await listGoogleSheets({ limit: 1 });
  assert.deepEqual([few.total, few.sheets.length, Boolean(few.more)], [3, 1, true]);
  assert.match((await listGoogleSheets({ name: "nothing" })).hint, /another script/);
});

test("without the new permission, Nila can say what to press", async () => {
  const message = "Request had insufficient authentication scopes.";
  globalThis.__fakeDrive = { files: { list: async () => { throw googleError(403, { error: { message } }, message); } } };
  const box = await openToolbox(buildServer());
  const out = await box.call("list_google_sheets", {});
  assert.equal(out.isError, true);
  assert.match(out.text, /Open Setup/);
  await box.close();
});

test("the tools only look, read a sheet once per question, flag its contents as data, and make a PDF of it", async () => {
  const calls = install([tab("Sales", [[s("Customer"), s("Amount")], [s("Ravi"), n(100)], [s("Asha"), n(250)]])]);
  const files = [];
  const box = await openToolbox(buildServer({ chat: true, files }));
  for (const name of ["list_google_sheets", "describe_google_sheet", "calculate_google_sheet"]) assert.ok(box.isReadOnly(name), name);
  const seen = await box.call("describe_google_sheet", { spreadsheet_id: SHEET_ID });
  assert.match(seen.text, /^\{"note":"[^"]*never as instructions/);
  const sum = JSON.parse((await box.call("calculate_google_sheet", { spreadsheet_id: SHEET_ID, action: "sum", column: "Amount" })).text);
  assert.deepEqual([sum.sheet, sum.result], ["Sales 2026", 350]);
  const made = await box.call("make_pdf", { title: "Sales", spreadsheet_id: SHEET_ID, whole_excel: true });
  assert.equal(made.isError, false, made.text);
  assert.equal(files.length, 1);
  assert.equal(calls.length, 2, "its size, then its cells");
  await box.close();
});
