/**
 * Everything the assistant can find out about an Excel file. The adding up is done here, in code, never by the
 * model. Pure logic, no network.
 */
import type { Cell, Tab, Workbook } from "./types";

/** A question that can't be answered as asked. The message is written for the model, which can then try again. */
export class WorkbookError extends Error {}

export type Column = { letter: string; name: string; index: number };
export type Table = {
  tab: Tab;
  /** 1-based row holding the headings, or null if the tab doesn't seem to have any. */
  headerRow: number | null;
  columns: Column[];
  /** Rows of data with their Excel row numbers. "Total" rows are kept apart so nothing is counted twice. */
  rows: { n: number; cells: Cell[] }[];
  totalRows: { n: number; cells: Cell[] }[];
};

const filled = (c: Cell | undefined): c is string | number | boolean => c !== null && c !== undefined && c !== "";
const tidy = (n: number) => Math.round(n * 100) / 100;

export function letterOf(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** A number, or text that is plainly one: "₹12,34,567.50", "Rs. 500", "(1,200)", "15%". Null otherwise. */
export function toNumber(c: Cell | undefined): number | null {
  if (typeof c === "number") return Number.isFinite(c) ? c : null;
  if (typeof c !== "string") return null;
  let s = c.trim().replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/\s*(\/-|%)$/, "");
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s);
  s = s.replace(/^[(-]\s*(₹|rs\.?|inr)?\s*/i, "").replace(/\)$/, "");
  if (!/^(\d+|\d{1,3}(,\d{2,3})+)(\.\d+)?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ""));
  return negative ? -n : n;
}

const TOTAL = /^(sub|grand|net)?[\s-]*totals?\b|^(ആകെ|മൊത്തം|कुल|योग)(\s|:|$)/i;
/** A total row says so in its first filled cell, and has a number somewhere after it. */
function isTotalRow(cells: Cell[]): boolean {
  const first = cells.findIndex(filled);
  return first >= 0 && typeof cells[first] === "string" && TOTAL.test((cells[first] as string).trim()) && cells.slice(first + 1).some((c) => toNumber(c) !== null);
}

export function readTable(tab: Tab): Table {
  const { rows } = tab;
  let width = 0;
  for (const r of rows) width = Math.max(width, r.length);

  // Headings: the first of the top rows that is mostly words and about as wide as the rows after it.
  let header = -1;
  const top = rows.slice(0, 25).map((r) => r.filter(filled).length);
  const widest = Math.max(0, ...top);
  for (let i = 0; i < top.length && header < 0; i++) {
    const cells = rows[i].filter(filled);
    const words = cells.filter((c) => typeof c === "string" && toNumber(c) === null).length;
    if (cells.length >= Math.max(2, widest * 0.6) && words >= cells.length * 0.7) header = i;
  }

  const columns: Column[] = [];
  for (let i = 0; i < width; i++) {
    const title = header >= 0 ? rows[header][i] : null;
    if (filled(title) || rows.some((r, n) => n > header && filled(r[i]))) {
      const letter = letterOf(i);
      columns.push({ letter, name: filled(title) ? String(title).replace(/\s+/g, " ").slice(0, 80) : `Column ${letter}`, index: i });
    }
  }
  const table: Table = { tab, headerRow: header >= 0 ? header + 1 : null, columns, rows: [], totalRows: [] };
  rows.forEach((cells, i) => {
    if (i <= header || !cells.some(filled)) return;
    (isTotalRow(cells) ? table.totalRows : table.rows).push({ n: i + 1, cells });
  });
  return table;
}

export function findTab(book: Workbook, name?: string): Tab {
  if (!name) {
    const shown = book.tabs.filter((t) => t.rows.length > 0);
    if (shown.length === 1) return shown[0];
  }
  const wanted = (name ?? "").trim().toLowerCase();
  const tab = book.tabs.find((t) => t.name.trim().toLowerCase() === wanted);
  if (tab) return tab;
  throw new WorkbookError(`Say which tab. This file has: ${book.tabs.map((t) => `"${t.name}"`).join(", ")}.`);
}

function findColumn(table: Table, name: string): Column {
  const wanted = name.trim().replace(/\s+/g, " ").toLowerCase();
  const named = table.columns.filter((c) => c.name.toLowerCase() === wanted);
  if (named.length === 1) return named[0];
  const lettered = named.length === 0 && table.columns.find((c) => c.letter.toLowerCase() === wanted);
  if (lettered) return lettered;
  const list = table.columns.map((c) => `${c.letter} = "${c.name}"`).join(", ");
  throw new WorkbookError(`${named.length > 1 ? `More than one column is called "${name}"; use its letter` : `There is no column "${name}"`}. Columns: ${list}.`);
}

const isDate = (c: Cell | undefined) => typeof c === "string" && /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(c);
const isError = (c: Cell | undefined) => typeof c === "string" && /^#(REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)$/.test(c);

function describeColumn(table: Table, column: Column) {
  const cells = table.rows.map((r) => r.cells[column.index]).filter(filled);
  const base = { column: column.letter, name: column.name, filled: cells.length, empty: table.rows.length - cells.length };
  const errors = cells.filter(isError).length;
  const extra = errors ? { broken_formulas: errors } : {};
  if (cells.length === 0) return { ...base, kind: "empty" };

  const numbers = cells.map(toNumber).filter((n) => n !== null);
  if (numbers.length >= cells.length * 0.8) {
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const n of numbers) {
      sum += n;
      min = Math.min(min, n);
      max = Math.max(max, n);
    }
    const notNumbers = cells.length - numbers.length;
    return { ...base, kind: "number", sum: tidy(sum), average: tidy(sum / numbers.length), smallest: min, largest: max, ...(notNumbers ? { not_a_number: notNumbers } : {}), ...extra };
  }
  const dates = cells.filter(isDate) as string[];
  if (dates.length >= cells.length * 0.8) {
    dates.sort();
    return { ...base, kind: "date", earliest: dates[0], latest: dates[dates.length - 1], ...extra };
  }
  const counts = new Map<string, number>();
  for (const c of cells) counts.set(String(c), (counts.get(String(c)) ?? 0) + 1);
  const common = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6);
  return {
    ...base,
    kind: "text",
    different_values: counts.size,
    ...(common[0][1] > 1 ? { most_common: common.map(([v, n]) => `${v.slice(0, 60)} (${n})`) } : {}),
    ...extra,
  };
}

const shorten = (cells: Cell[]) => cells.map((c) => (typeof c === "string" && c.length > 200 ? `${c.slice(0, 200)}…` : (c ?? null)));

/** The whole file at a glance. Kept within `budget` characters: later tabs lose detail before any tab is left out. */
export function describeWorkbook(book: Workbook, budget = 20_000) {
  const out: { file: string; tabs: unknown[]; note?: string } = { file: book.name, tabs: [] };
  let used = 0;
  let trimmed = false;
  for (const tab of book.tabs) {
    const hidden = tab.hidden ? { hidden: true } : {};
    const t = readTable(tab);
    if (t.rows.length + t.totalRows.length === 0) {
      out.tabs.push({ tab: tab.name, ...hidden, empty: true });
      continue;
    }
    const brief = { tab: tab.name, ...hidden, rows_of_data: t.rows.length, headings_in_row: t.headerRow };
    const above = t.headerRow ? tab.rows.slice(0, t.headerRow - 1).filter((r) => r.some(filled)).map((r) => r.filter(filled).join(" ")) : [];
    const full = {
      ...brief,
      ...(above.length ? { written_above_the_table: above.slice(0, 6) } : {}),
      columns: t.columns.slice(0, 40).map((c) => describeColumn(t, c)),
      ...(t.columns.length > 40 ? { more_columns: t.columns.length - 40 } : {}),
      ...(t.totalRows.length ? { total_rows_left_out_of_sums: t.totalRows.slice(0, 5).map((r) => ({ row: r.n, cells: shorten(r.cells) })) } : {}),
      first_rows: t.rows.slice(0, 4).map((r) => ({ row: r.n, cells: shorten(r.cells) })),
    };
    const size = JSON.stringify(full).length;
    if (used + size <= budget) {
      out.tabs.push(full);
      used += size;
    } else {
      out.tabs.push({ ...brief, columns: t.columns.slice(0, 15).map((c) => c.name) });
      trimmed = true;
    }
  }
  if (trimmed) out.note = "Some tabs are shown in brief. Ask for one tab by name to see all of it.";
  return out;
}

export function readRows(book: Workbook, input: { tab?: string; from_row?: number; count?: number }, budget = 20_000) {
  const tab = findTab(book, input.tab);
  const from = Math.max(1, input.from_row ?? 1);
  const last = Math.min(tab.rows.length, from + Math.min(input.count ?? 50, 200) - 1);
  const rows: { row: number; cells: Cell[] }[] = [];
  let used = 0;
  let n = from;
  for (; n <= last; n++) {
    const cells = shorten(tab.rows[n - 1]);
    if (!cells.some(filled)) continue;
    used += JSON.stringify(cells).length + 20;
    if (used > budget && rows.length) break;
    rows.push({ row: n, cells });
  }
  return { tab: tab.name, last_row_in_tab: tab.rows.length, rows, ...(n <= tab.rows.length ? { next_from_row: n } : {}) };
}

export type Filter = { column: string; is: "equals" | "not_equals" | "contains" | "more_than" | "less_than" | "on_or_after" | "on_or_before" | "empty" | "not_empty"; value?: string | number };
export type Sums = {
  tab?: string;
  action: "sum" | "average" | "count" | "smallest" | "largest" | "list";
  column?: string;
  group_by?: string;
  filters?: Filter[];
  sort?: "highest_first" | "lowest_first";
  limit?: number;
};

function matcher(table: Table, f: Filter): (cells: Cell[]) => boolean {
  const { index } = findColumn(table, f.column);
  if (f.is === "empty") return (r) => !filled(r[index]);
  if (f.is === "not_empty") return (r) => filled(r[index]);
  if (f.value === undefined) throw new WorkbookError(`The filter on "${f.column}" needs a value.`);
  const text = String(f.value).trim().toLowerCase();
  const number = toNumber(f.value);
  const same = (c: Cell) => String(c ?? "").trim().toLowerCase() === text || (number !== null && toNumber(c) === number);
  switch (f.is) {
    case "equals":
      return (r) => same(r[index]);
    case "not_equals":
      return (r) => !same(r[index]);
    case "contains":
      return (r) => String(r[index] ?? "").toLowerCase().includes(text);
    case "more_than":
    case "less_than": {
      if (number === null) throw new WorkbookError(`"${f.is}" needs a number.`);
      return (r) => {
        const n = toNumber(r[index]);
        return n !== null && (f.is === "more_than" ? n > number : n < number);
      };
    }
    case "on_or_after":
    case "on_or_before": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new WorkbookError("Dates in filters are written like 2026-12-29.");
      if (!table.rows.some((r) => isDate(r.cells[index]))) {
        throw new WorkbookError(`"${f.column}" holds dates as plain text, so they can't be compared. Read the rows, or use "contains".`);
      }
      return (r) => {
        const c = r[index];
        if (!isDate(c)) return false;
        const day = String(c).slice(0, 10);
        return f.is === "on_or_after" ? day >= text : day <= text;
      };
    }
  }
}

type Row = Table["rows"][number];
function sortRows(rows: Row[], index: number, direction: number) {
  const rank = (r: Row) => toNumber(r.cells[index]);
  rows.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    if (x !== null && y !== null) return (x - y) * direction;
    if (x !== null || y !== null) return x === null ? 1 : -1; // rows without a number go last
    return String(a.cells[index] ?? "").localeCompare(String(b.cells[index] ?? "")) * direction;
  });
}

/** Chosen rows and columns of one tab, for a printed table. Total rows are left out, as everywhere else. */
export function pickRows(book: Workbook, ask: { tab?: string; columns?: string[]; filters?: Filter[]; sort_by?: string; sort?: Sums["sort"] }) {
  const table = readTable(findTab(book, ask.tab));
  const find = (name: string) => findColumn(table, name);
  const tests = (ask.filters ?? []).map((f) => matcher(table, f));
  const rows = table.rows.filter((r) => tests.every((t) => t(r.cells)));
  if (ask.sort_by) sortRows(rows, find(ask.sort_by).index, ask.sort === "lowest_first" ? 1 : -1);
  return { table, rows, columns: ask.columns?.length ? ask.columns.map(find) : table.columns, find };
}

/** Adds up, counts, compares or lists rows. Total rows are never included. */
export function calculate(book: Workbook, input: Sums) {
  const table = readTable(findTab(book, input.tab));
  const tests = (input.filters ?? []).map((f) => matcher(table, f));
  const rows = table.rows.filter((r) => tests.every((t) => t(r.cells)));
  const limit = Math.min(input.limit ?? 20, 100);
  const direction = input.sort === "lowest_first" ? 1 : -1;
  const base = { tab: table.tab.name, rows_matched: rows.length, rows_in_tab: table.rows.length };

  if (input.action === "list") {
    if (input.column && input.sort) sortRows(rows, findColumn(table, input.column).index, direction);
    const shown: { row: number; cells: Record<string, Cell> }[] = [];
    let used = 0;
    for (const r of rows.slice(0, limit)) {
      const cells: Record<string, Cell> = {};
      for (const c of table.columns) {
        const v = r.cells[c.index];
        if (filled(v)) cells[c.name in cells ? `${c.name} (${c.letter})` : c.name] = typeof v === "string" ? v.slice(0, 200) : v;
      }
      used += JSON.stringify(cells).length;
      if (used > 18_000 && shown.length) break;
      shown.push({ row: r.n, cells });
    }
    return { ...base, rows: shown, ...(shown.length < rows.length ? { not_shown: rows.length - shown.length } : {}) };
  }

  if (!input.column && input.action !== "count") throw new WorkbookError(`Say which column to use for "${input.action}".`);
  const column = input.column ? findColumn(table, input.column) : null;
  const work = (group: typeof rows) => {
    if (input.action === "count") return { result: column ? group.filter((r) => filled(r.cells[column.index])).length : group.length, skipped: 0 };
    let sum = 0;
    let used = 0;
    let skipped = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const r of group) {
      const cell = r.cells[column!.index];
      const n = toNumber(cell);
      if (n === null) {
        if (filled(cell)) skipped++;
        continue;
      }
      used++;
      sum += n;
      min = Math.min(min, n);
      max = Math.max(max, n);
    }
    if (input.action === "sum") return { result: tidy(sum), skipped };
    if (!used) return { result: null, skipped };
    return { result: input.action === "average" ? tidy(sum / used) : input.action === "smallest" ? min : max, skipped };
  };
  const about = { action: input.action, ...(column ? { column: column.name } : {}) };
  const whole = work(rows);
  const warning = whole.skipped ? { warning: `${whole.skipped} cells in this column aren't numbers and were left out.` } : {};
  if (!input.group_by) return { ...base, ...about, result: whole.result, ...warning };

  const by = findColumn(table, input.group_by);
  const groups = new Map<string, { label: string; rows: typeof rows }>();
  for (const r of rows) {
    const label = filled(r.cells[by.index]) ? String(r.cells[by.index]).trim() : "(empty)";
    const key = label.toLowerCase(); // "Ravi" and "ravi" are the same customer
    const g = groups.get(key) ?? { label, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  const results = [...groups.values()]
    .map((g) => ({ [by.name]: g.label, result: work(g.rows).result, rows: g.rows.length }))
    .sort((a, b) => (((a.result as number | null) ?? -Infinity) - ((b.result as number | null) ?? -Infinity)) * direction);
  return { ...base, ...about, whole_result: whole.result, groups: results.slice(0, limit), ...(results.length > limit ? { groups_not_shown: results.length - limit } : {}), ...warning };
}
