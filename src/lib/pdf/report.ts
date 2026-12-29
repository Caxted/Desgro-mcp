/** Turns what the assistant asked for into a report. Tables from the Excel file are copied by code, never retyped by the model. */
import { WorkbookError, calculate, pickRows, readTable, toNumber, type Filter, type Sums, type Table } from "@/lib/workbook/analyze";
import type { Cell, Workbook } from "@/lib/workbook/types";
import { scriptLanguage } from "@/lib/sarvam/languages";
import type { Grid, Part, Report } from "./draw";

export type ExcelTable = {
  tab?: string;
  columns?: string[];
  filters?: Filter[];
  sort_by?: string;
  sort?: Sums["sort"];
  limit?: number;
  total_columns?: string[];
  group_by?: string;
  action?: "sum" | "average" | "count" | "smallest" | "largest";
  column?: string;
};
export type PdfRequest = {
  title: string;
  subtitle?: string;
  figures?: { label: string; value: string }[];
  sections?: { heading?: string; text?: string; points?: string[]; table?: { columns: string[]; rows: (string | number)[][] }; excel_table?: ExcelTable }[];
  whole_excel?: boolean;
  tabs?: string[];
};

/** Rows from the Excel file in one PDF. Far more than anyone reads, and it keeps the wait short. */
const MAX_ROWS = 3000;

const SAY = {
  "en-IN": { all: "All tabs at a glance", tab: "Tab", about: "Details", count: "Tabs with entries", total: "Total", left: (n: number) => `${n} more rows are not shown here.`, empty: (s: string) => `Tabs with nothing in them: ${s}`, date: "Prepared on" },
  "ml-IN": { all: "എല്ലാം ഒറ്റനോട്ടത്തിൽ", tab: "ടാബ്", about: "വിവരം", count: "വിവരങ്ങളുള്ള ടാബുകൾ", total: "ആകെ", left: (n: number) => `${n} വരികൾ കൂടി ഉണ്ട്, ഇവിടെ കാണിച്ചിട്ടില്ല.`, empty: (s: string) => `ഒന്നും എഴുതിയിട്ടില്ലാത്ത ടാബുകൾ: ${s}`, date: "തയ്യാറാക്കിയ തീയതി:" },
  "hi-IN": { all: "एक नज़र में", tab: "टैब", about: "विवरण", count: "भरे हुए टैब", total: "कुल", left: (n: number) => `${n} और पंक्तियाँ यहाँ नहीं दिखाई गई हैं।`, empty: (s: string) => `खाली टैब: ${s}`, date: "तैयार करने की तारीख:" },
};

const PLAIN = /phone|mobile|contact|whats\s?app|\b(no|number|id|code|pin|year)\b\.?$|ഫോൺ|നമ്പർ|फ़ोन|फोन|नंबर/i;

/** How a cell reads on paper: 1234567.5 → 12,34,567.5 and 2026-12-29 → 29-12-2026. Phone numbers and years stay as they are. */
export function show(c: Cell | undefined, heading = ""): string {
  if (c === null || c === undefined) return "";
  if (typeof c === "boolean") return c ? "Yes" : "No";
  if (typeof c === "number") {
    if (PLAIN.test(heading.trim()) || (Number.isInteger(c) && (Math.abs(c) >= 1e9 || (!heading && c >= 1990 && c < 2100)))) return String(c);
    return c.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(c) ? 0 : 2, maximumFractionDigits: 2 });
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})( \d{2}:\d{2})?$/.exec(c);
  return date ? `${date[3]}-${date[2]}-${date[1]}${date[4] && date[4] !== " 00:00" ? date[4] : ""}` : c.trim();
}

function gridOf(table: Table, rows: { cells: Cell[]; total?: boolean }[], columns = table.columns): Grid {
  const numeric = columns.map((c) => {
    const cells = rows.map((r) => r.cells[c.index]).filter((v) => v !== null && v !== undefined && v !== "");
    return cells.length > 0 && cells.filter((v) => toNumber(v) !== null).length >= cells.length * 0.7;
  });
  return {
    columns: table.headerRow ? columns.map((c) => (/^Column [A-Z]+$/.test(c.name) ? "" : c.name)) : null,
    numeric,
    rows: rows.map((r) => ({ cells: columns.map((c) => show(r.cells[c.index], c.name)), ...(r.total ? { total: true } : {}) })),
  };
}

function fromExcel(book: Workbook, ask: ExcelTable, say: (typeof SAY)["en-IN"]): { grid: Grid; note?: string } {
  if (ask.group_by) {
    const action = ask.action ?? "sum";
    const out = calculate(book, { tab: ask.tab, action, column: ask.column, group_by: ask.group_by, filters: ask.filters, sort: ask.sort, limit: ask.limit ?? 100 });
    if (!("groups" in out) || !out.groups) throw new WorkbookError("That couldn't be grouped.");
    const rows: Grid["rows"] = out.groups.map((g) => ({ cells: [show(Object.values(g)[0] as Cell), show(g.result as number | null)] }));
    const hidden = "groups_not_shown" in out ? out.groups_not_shown : 0;
    if (action === "sum" || action === "count") rows.push({ cells: [say.total, show(out.whole_result as number)], total: true });
    return { grid: { columns: [ask.group_by, ask.column ?? say.total], numeric: [false, true], rows }, ...(hidden ? { note: say.left(hidden) } : {}) };
  }
  const { table, rows, columns, find } = pickRows(book, { ...ask, sort_by: ask.sort_by });
  const limit = Math.min(ask.limit ?? MAX_ROWS, MAX_ROWS);
  const shown: { cells: Cell[]; total?: boolean }[] = rows.slice(0, limit); // totals below are of these rows, the ones on the page
  if (ask.total_columns?.length) {
    const cells: Cell[] = [];
    for (const name of ask.total_columns) {
      const { index } = find(name);
      cells[index] = Math.round(shown.reduce((sum, r) => sum + (toNumber(r.cells[index]) ?? 0), 0) * 100) / 100;
    }
    const label = columns.find((c) => cells[c.index] === undefined);
    if (label) cells[label.index] = say.total;
    shown.push({ cells, total: true });
  }
  return { grid: gridOf(table, shown, columns), ...(rows.length > limit ? { note: say.left(rows.length - limit) } : {}) };
}

/** "Project 1: Nandakumar" on the tab "Project 1" is just "Nandakumar" when it stands beside the tab's name. */
function besideName(text = "", tab: string): string {
  const same = text.toLowerCase().startsWith(tab.trim().toLowerCase()) && /^\s*[:\-–|]\s*\S/.test(text.slice(tab.trim().length));
  return (same ? text.slice(tab.trim().length).replace(/^\s*[:\-–|]\s*/, "") : text).slice(0, 100);
}

type Summary = { part: Part; figures: Report["figures"] };
/** Adding these up means nothing: rates, percentages, serial numbers. */
const NOT_ADDED = /rate|price|percent|%|\bper\b|\bage\b|^(sl|sr|s)\b|serial|വില|നിരക്ക്|ശതമാനം|दर|प्रतिशत/i;

/**
 * When the tabs are alike (one for each project, month or branch), a table with one row for each and the sums of the
 * money columns they share. Worked out here so it is always there and always right. Null when they have little in common.
 */
function summarise(tables: { table: Table; about: string }[], say: (typeof SAY)["en-IN"]): Summary | null {
  if (tables.length < 2) return null;
  const shared = new Map<string, { label: string; tabs: number; money: boolean }>();
  const sums = tables.map(({ table }) => {
    const row = new Map<string, number>();
    const seen = new Set<string>();
    for (const c of table.headerRow ? table.columns : []) {
      const key = c.name.toLowerCase();
      // The same heading twice in one tab: which one is meant can't be known, so neither is added up.
      const twice = table.columns.filter((o) => o.name.toLowerCase() === key).length > 1;
      if (twice || seen.has(key) || /^Column [A-Z]+$/.test(c.name) || PLAIN.test(c.name) || NOT_ADDED.test(c.name)) continue;
      seen.add(key);
      const cells = table.rows.map((r) => r.cells[c.index]).filter((v) => v !== null && v !== undefined && v !== "");
      const numbers = cells.map(toNumber).filter((n) => n !== null);
      const entry = shared.get(key) ?? { label: c.name, tabs: 0, money: true };
      if (cells.length && numbers.length < cells.length * 0.8) entry.money = false;
      if (numbers.some((n) => Math.abs(n) >= 1e9)) entry.money = false;
      if (numbers.length) entry.tabs++;
      shared.set(key, entry);
      row.set(key, Math.round(numbers.reduce((a, b) => a + b, 0) * 100) / 100);
    }
    return row;
  });
  const keys = [...shared].filter(([, e]) => e.money && e.tabs >= Math.max(2, tables.length / 2)).slice(0, 6);
  if (!keys.length) return null;
  const whole = keys.map(([key]) => Math.round(sums.reduce((a, row) => a + (row.get(key) ?? 0), 0) * 100) / 100);
  const about = tables.some((t) => t.about);
  const lead = (tab: string, text: string) => (about ? [tab, text] : [tab]);
  return {
    part: {
      heading: say.all,
      grid: {
        columns: [...lead(say.tab, say.about), ...keys.map(([, e]) => e.label)],
        numeric: [...lead("", "").map(() => false), ...keys.map(() => true)],
        rows: [
          ...tables.map((t, i) => ({ cells: [...lead(t.table.tab.name, t.about), ...keys.map(([key]) => show(sums[i].get(key), " "))] })),
          { cells: [...lead(say.total, ""), ...whole.map((n) => show(n, " "))], total: true },
        ],
      },
    },
    figures: [{ label: say.count, value: String(tables.length) }, ...keys.slice(0, 5).map(([, e], i) => ({ label: `${say.total}: ${e.label}`, value: show(whole[i], " ") }))],
  };
}

/** Every tab as it stands: what is written above the table, then all rows in their own order, totals marked. */
function wholeTabs(book: Workbook, names: string[] | undefined, say: (typeof SAY)["en-IN"]): { parts: Part[]; summary: Summary | null } {
  const wanted = names?.map((n) => n.trim().toLowerCase());
  for (const [i, n] of (wanted ?? []).entries()) {
    if (!book.tabs.some((t) => t.name.trim().toLowerCase() === n)) throw new WorkbookError(`There is no tab "${names![i]}". Tabs: ${book.tabs.map((t) => `"${t.name}"`).join(", ")}.`);
  }
  const parts: Part[] = [];
  const tables: { table: Table; about: string }[] = [];
  const empty: string[] = [];
  let left = MAX_ROWS;
  for (const tab of book.tabs) {
    if (wanted ? !wanted.includes(tab.name.trim().toLowerCase()) : tab.hidden) continue;
    const table = readTable(tab);
    const rows = [...table.rows, ...table.totalRows.map((r) => ({ ...r, total: true }))].sort((a, b) => a.n - b.n);
    const above = (table.headerRow ? tab.rows.slice(0, table.headerRow - 1) : [])
      .map((r) => r.map((c) => show(c)).filter(Boolean).join("   "))
      .filter(Boolean);
    if (!rows.length && !above.length) {
      empty.push(tab.name);
      continue;
    }
    tables.push({ table, about: besideName(above[0], tab.name) });
    const shown = rows.slice(0, Math.max(0, left));
    left -= shown.length;
    parts.push({
      heading: tab.name,
      about: besideName(above[0], tab.name) || undefined,
      text: above.join("\n") || undefined,
      ...(shown.length ? { grid: gridOf(table, shown) } : {}),
      ...(shown.length < rows.length ? { note: say.left(rows.length - shown.length) } : {}),
    });
  }
  if (empty.length) parts.unshift({ note: say.empty(empty.join(", ")) });
  return { parts, summary: summarise(tables, say) };
}

export function planReport(ask: PdfRequest, book: Workbook | null, now = new Date()): Report {
  const say = SAY[scriptLanguage(`${ask.title} ${ask.subtitle ?? ""}`)];
  const needBook = () => {
    if (!book) throw new WorkbookError("No Excel file is open, so nothing can be taken from it.");
    return book;
  };
  // Models like **bold** and bullets; neither belongs on paper.
  const plain = (s?: string) => s?.replace(/\*\*|__|^#+\s*/gm, "").replace(/\\n/g, "\n").trim() || undefined;
  const parts: Part[] = (ask.sections ?? []).map((s) => {
    const part: Part = { heading: plain(s.heading), text: plain(s.text), points: s.points?.map((p) => plain(p.replace(/^\s*[-•*]\s+/, "")) ?? "").filter(Boolean) };
    if (s.excel_table) return { ...part, ...fromExcel(needBook(), s.excel_table, say) };
    if (s.table?.rows.length) {
      const { columns, rows } = s.table;
      const count = Math.max(columns.length, ...rows.map((r) => r.length));
      const wide = Array.from({ length: count }, (_, i) => columns[i] ?? "");
      part.grid = {
        columns: wide,
        numeric: wide.map((_, i) => rows.filter((r) => toNumber(r[i]) !== null).length >= rows.length * 0.7),
        rows: rows.map((r) => ({ cells: wide.map((h, i) => (typeof r[i] === "number" ? show(r[i], h) : (plain(r[i] as string | undefined) ?? ""))) })),
      };
    }
    return part;
  });
  let figures = (ask.figures ?? []).map((f) => ({ label: plain(f.label) ?? "", value: plain(f.value) ?? "" }));
  let own = parts.length;
  if (ask.whole_excel || ask.tabs?.length) {
    const whole = wholeTabs(needBook(), ask.tabs?.length ? ask.tabs : undefined, say);
    if (whole.summary) {
      parts.push(whole.summary.part);
      if (!figures.length) figures = whole.summary.figures;
    }
    own = parts.length;
    parts.push(...whole.parts);
  }
  if (!parts.some((p) => p.text || p.grid || p.points?.length || p.heading) && !ask.figures?.length) throw new WorkbookError("There is nothing in this PDF yet. Pass sections, or whole_excel for the open Excel file.");
  const headed = parts.slice(own).filter((p) => p.heading).length;
  const first = parts.findIndex((p, i) => i >= own && p.heading);
  if (headed > 1) parts[first].newPage = true;
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).format(now).replace(/\//g, "-");
  return {
    title: plain(ask.title) ?? "Report",
    subtitle: plain(ask.subtitle),
    date: `${say.date} ${day}`,
    figures,
    parts,
    ...(headed > 3 ? { contentsFrom: first } : {}),
  };
}

/** A name that is safe on every computer, keeping Malayalam and Hindi letters. */
export const fileName = (title: string): string =>
  `${title.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}\u200c\u200d ._-]+/gu, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "").slice(0, 80).trim() || "Report"}.pdf`;
