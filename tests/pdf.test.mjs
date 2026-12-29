// PDFs made in the chat: the figures come from the file, not the model, and the owner really gets the file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { resultsSentAfter, say, scriptedModel, useTools as toolCalls } from "./support/fake-anthropic.mjs";
import { runChat } from "../src/lib/chat/run.ts";
import { toldHistory } from "../src/lib/chat/told.ts";
import { openToolbox } from "../src/lib/chat/toolbox.ts";
import { owesPdf } from "../src/lib/chat/voice-mail.ts";
import { buildServer } from "../src/lib/mcp-server.ts";
import { drawReport } from "../src/lib/pdf/draw.ts";
import { fileName, planReport, show } from "../src/lib/pdf/report.ts";

const book = {
  name: "projects.xlsx",
  tabs: [
    { name: "Project 1", rows: [["Project 1: Nandakumar"], [], ["Date", "Material", "Amount", "Phone"], ["2026-01-05", "മണൽ", 12500, 9876543210], ["2026-01-09", "Cement", 2050.5, null], ["2026-02-01", "Sand", 100000, null], ["Total", null, 114550.5, null]] },
    { name: "Empty", rows: [] },
    { name: "Secret", hidden: true, rows: [["A", "B"], ["x", 1]] },
  ],
};
const NOW = new Date("2026-12-30T01:35:00+05:30");
const plan = (ask, b = book) => planReport({ title: "Report", ...ask }, b, NOW);

test("a whole file goes in as it is: heading, every row in order, its own total marked, empty and hidden tabs handled", () => {
  const r = plan({ whole_excel: true });
  assert.equal(r.date, "Prepared on 30-12-2026");
  assert.match(r.parts[0].note, /nothing in them: Empty$/);
  const [part, ...rest] = r.parts.slice(1);
  assert.equal(rest.length, 0, "the hidden tab is left out");
  assert.equal(part.about, "Nandakumar");
  assert.deepEqual(part.grid.columns, ["Date", "Material", "Amount", "Phone"]);
  assert.deepEqual(part.grid.numeric, [false, false, true, true]);
  assert.deepEqual(part.grid.rows.map((x) => x.cells), [
    ["05-01-2026", "മണൽ", "12,500", "9876543210"],
    ["09-01-2026", "Cement", "2,050.50", ""],
    ["01-02-2026", "Sand", "1,00,000", ""],
    ["Total", "", "1,14,550.50", ""],
  ]);
  assert.deepEqual(part.grid.rows.map((x) => !!x.total), [false, false, false, true]);
  assert.equal(plan({ tabs: ["secret"] }).parts[0].heading, "Secret", "unless asked for by name");
  assert.throws(() => plan({ tabs: ["Project 9"] }), /no tab "Project 9"/);
});

test("tabs that are alike get a summary with exact totals, leaving out what shouldn't be added up", () => {
  const tab = (n, amounts) => ({ name: `Project ${n}`, rows: [[`Client ${n}`], ["Date", "Amount", "Rate", "Phone", "Paid", "Paid"], ...amounts.map((a) => ["2026-01-01", a, 5, 9876543210, 1, 2]), ["Total", 999, null, null, null, null]] });
  const r = plan({ whole_excel: true }, { name: "p", tabs: [tab(1, [100, 250.5]), tab(2, [2000])] });
  assert.deepEqual(r.parts[0].grid.columns, ["Tab", "Details", "Amount"]);
  assert.deepEqual(r.parts[0].grid.rows.map((x) => x.cells), [["Project 1", "Client 1", "350.50"], ["Project 2", "Client 2", "2,000"], ["Total", "", "2,350.50"]]);
  assert.deepEqual(r.figures, [{ label: "Tabs with entries", value: "2" }, { label: "Total: Amount", value: "2,350.50" }]);
  assert.deepEqual(plan({ whole_excel: true, figures: [{ label: "A", value: "1" }] }, { name: "p", tabs: [tab(1, [1]), tab(2, [2])] }).figures, [{ label: "A", value: "1" }]);
  const unlike = plan({ whole_excel: true }, { name: "p", tabs: [{ name: "X", rows: [["A", "B"], ["x", 1]] }, { name: "Y", rows: [["C", "D"], ["x", 1]] }] });
  assert.deepEqual(unlike.parts.map((p) => p.heading), ["X", "Y"], "no summary when the tabs have nothing in common");
});

test("a chosen table: sorted, with a total of the rows that are shown", () => {
  const { grid, note } = plan({ sections: [{ excel_table: { tab: "Project 1", columns: ["Material", "Amount"], sort_by: "Amount", limit: 2, total_columns: ["Amount"] } }] }).parts[0];
  assert.deepEqual(grid.rows.map((r) => r.cells), [["Sand", "1,00,000"], ["മണൽ", "12,500"], ["Total", "1,12,500"]]);
  assert.match(note, /^1 more rows/);
  const grouped = plan({ title: "റിപ്പോർട്ട്", sections: [{ excel_table: { tab: "Project 1", group_by: "Material", column: "Amount" } }] }).parts[0].grid;
  assert.deepEqual(grouped.rows.at(-1), { cells: ["ആകെ", "1,14,550.50"], total: true });
});

test("figures read the Indian way; phone numbers and years are left alone", () => {
  assert.equal(show(1234567.5), "12,34,567.50");
  assert.equal(show(2026), "2026");
  assert.equal(show(2000, "Amount"), "2,000");
  assert.equal(show(2024, "Year"), "2024");
  assert.equal(show(12345, "Invoice No."), "12345");
  assert.equal(show(9876543210, "Amount"), "9876543210");
});

test("nothing to print, or no file open, is said plainly", () => {
  assert.throws(() => plan({}), /nothing in this PDF/);
  assert.throws(() => plan({ whole_excel: true }, null), /No Excel file is open/);
  assert.equal(fileName('Sales: "May/June" റിപ്പോർട്ട്'), "Sales May June റിപ്പോർട്ട്.pdf");
  assert.equal(fileName("../../x"), "x.pdf");
});

test("draws a real PDF in all three languages, with very wide, very long and awkward content", async () => {
  const wide = { name: "Wide", rows: [Array.from({ length: 40 }, (_, i) => `Heading ${i}`), ...Array.from({ length: 300 }, () => Array.from({ length: 40 }, (_, i) => i * 99999))] };
  const odd = { name: "Odd 😀", rows: [["Note", "Link"], ["x ".repeat(3000), `https://example.com/${"a".repeat(400)}`], ["क्षमा कीजिए ₹500", "ക്ഷമിക്കണം\nവരി"]] };
  const r = plan({ title: "പ്രോജക്റ്റ് റിപ്പോർട്ട്", figures: [{ label: "ആകെ", value: "₹1,14,550" }], sections: [{ heading: "ചുരുക്കം", text: "**Bold** text", points: ["- one"], table: { columns: ["A", "B"], rows: [["x", 5], ["y"]] } }], whole_excel: true }, { name: "w", tabs: [...book.tabs, wide, odd, { name: "T4", rows: [["a", "b"], ["c", 1]] }] });
  assert.equal(r.parts[0].text, "Bold text");
  assert.equal(r.parts[0].points[0], "one");
  assert.ok(r.contentsFrom > 0);
  const { pdf, pages } = await drawReport(r);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.equal(pdf.toString("latin1").match(/\/Type \/Page\b/g).length, pages);
  assert.ok(pages > 10 && pages < 120, `${pages} pages`);
});

// ---------------------------------------------------------------- in the chat

const boxes = [];
after(async () => Promise.all(boxes.map((b) => b.close())));
async function chat(turns, question = "എനിക്ക് PDF വേണം") {
  const files = [];
  const toolbox = await openToolbox(buildServer({ chat: true, files, workbook: book }));
  boxes.push(toolbox);
  const script = scriptedModel(turns);
  const events = [];
  await runChat({ client: script.client, model: "claude-opus-5-5", toolbox, files, history: [{ role: "user", content: question }], secret: "s".repeat(40), emit: (e) => events.push(e) });
  return { calls: script.calls, made: events.filter((e) => e.type === "file"), text: events.filter((e) => e.type === "text").map((e) => e.text).join("") };
}
const MAKE = toolCalls([["make_pdf", { title: "Projects", whole_excel: true }]]);

test("the owner gets the file; the model only hears that it was made", async () => {
  const r = await chat([MAKE, say("ഇതാ.")]);
  assert.equal(r.made.length, 1);
  assert.equal(r.made[0].name, "Projects.pdf");
  assert.equal(Buffer.from(r.made[0].base64, "base64").subarray(0, 5).toString(), "%PDF-");
  const told = resultsSentAfter(r.calls[1])[0].content;
  assert.ok(told.length < 1000 && /Projects\.pdf/.test(told));
});

test("'I can't make PDFs', or claiming one that isn't there, is put right without being asked again", async () => {
  for (const wrong of ["ക്ഷമിക്കണം, എനിക്ക് PDF ഉണ്ടാക്കാൻ കഴിയില്ല.", "Your PDF is ready."]) {
    const r = await chat([say(wrong), MAKE]);
    assert.equal(r.made.length, 1, wrong);
  }
  assert.match((await chat([say("The PDF is ready."), say("Yes.")])).text, /didn't get made/);
  assert.equal((await chat([say("Your day is ready.")], "how is my day?")).calls.length, 1, "other questions are left alone");
  assert.equal(owesPdf("പിഡിഎഫ് ഉണ്ടാക്ക്", "ഏത് മാസത്തെ കണക്കാണ് വേണ്ടത്?"), false, "asking something back is fine");
});

test("only the chat has the PDF tool, and later questions know a PDF was made", async () => {
  const box = await openToolbox(buildServer());
  boxes.push(box);
  assert.equal(box.has("make_pdf"), false);
  const told = toldHistory([{ role: "assistant", text: "Here.", cards: [{ kind: "file", name: "Projects.pdf" }] }, { role: "user", text: "make it shorter", cards: [] }]);
  assert.match(told[1].content, /You made the PDF "Projects\.pdf"/);
});
