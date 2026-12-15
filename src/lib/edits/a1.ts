/**
 * Spreadsheet addressing ("A1 notation") and cell handling, kept apart from any Google call
 * so the rules are easy to test: which ranges may be written, how big, and how cells are compared.
 */
import { createHash } from "node:crypto";
import { ProposalError, clip } from "@/lib/edits/errors";

/** What a cell can hold. `null` from a caller is treated as an empty cell. */
export type Cell = string | number | boolean;

/** A block of cells on one tab. Columns and rows are 1-based and inclusive. */
export type CellRange = { tab: string; c1: number; r1: number; c2: number; r2: number };

export const MAX_COLUMN = 18278; // "ZZZ", the widest address this code accepts
export const MAX_ROW = 10_000_000;
export const MAX_WRITE_CELLS = 500;
export const MAX_CLEAR_CELLS = 10_000;
const MAX_CELL_CHARS = 5000;
const MAX_TAB_CHARS = 100;

export function colToNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numberToCol(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - m) / 26);
  }
  return s;
}

/** Tab names are always quoted in what we send to Google, so a tab called "Q1" or "My Tab" can't be misread. */
export function quoteTab(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

/** The tab name as a person would write it: quoted only when it has to be. */
export function niceTab(tab: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(tab) && !/^[A-Za-z]{1,3}\d+$/.test(tab) ? tab : quoteTab(tab);
}

export function checkTabName(tab: string): string {
  if (typeof tab !== "string" || tab.trim() === "" || tab.length > MAX_TAB_CHARS || /[\u0000-\u001f]/.test(tab)) {
    throw new ProposalError("The tab name is missing or not valid.");
  }
  return tab;
}

/** Splits "Tasks!A1:B2" or "'My Tab'!A1" into the tab name and the cell part. `tab` is null if none was given. */
export function splitTab(range: string): { tab: string | null; ref: string } {
  const s = String(range ?? "").trim();
  if (s.startsWith("'")) {
    let i = 1;
    let tab = "";
    while (i < s.length) {
      if (s[i] === "'") {
        if (s[i + 1] === "'") {
          tab += "'";
          i += 2;
          continue;
        }
        break;
      }
      tab += s[i++];
    }
    if (s[i] !== "'" || s[i + 1] !== "!") {
      throw new ProposalError(
        `Couldn't read the range "${clip(range)}". Use a form like Tasks!A2:C4, with the tab name in quotes if it has spaces.`
      );
    }
    return { tab: checkTabName(tab), ref: s.slice(i + 2) };
  }
  const bang = s.lastIndexOf("!");
  if (bang < 0) return { tab: null, ref: s };
  return { tab: checkTabName(s.slice(0, bang)), ref: s.slice(bang + 1) };
}

const CELL = /^\$?([A-Za-z]{1,3})\$?(\d{1,8})$/;

function parseCell(ref: string): { c: number; r: number } | null {
  const m = CELL.exec(ref);
  if (!m) return null;
  const c = colToNumber(m[1]);
  const r = Number(m[2]);
  if (c < 1 || c > MAX_COLUMN || r < 1 || r > MAX_ROW) return null;
  return { c, r };
}

/**
 * A block of cells with a tab, like Tasks!A2:C4 or Tasks!A2. Anything that could silently mean
 * "the wrong place" is refused: no tab, whole columns (A:C), whole rows (2:4), or open-ended ranges.
 */
export function parseBoundedRange(range: string): CellRange {
  if (typeof range !== "string" || range.length > 200) {
    throw new ProposalError("The range is missing or too long.");
  }
  const { tab, ref } = splitTab(range);
  if (!tab) {
    throw new ProposalError(`Say which tab to use, like Tasks!A2:C4. "${clip(range)}" has no tab name.`);
  }
  const parts = ref.split(":");
  const a = parts.length <= 2 ? parseCell(parts[0]) : null;
  const b = parts.length === 2 ? parseCell(parts[1]) : a;
  if (!a || !b) {
    throw new ProposalError(
      `"${clip(range)}" isn't a block of cells. Use a form like Tasks!A2:C4 or Tasks!A2. Whole columns such as A:C aren't allowed when changing data.`
    );
  }
  return { tab, c1: Math.min(a.c, b.c), r1: Math.min(a.r, b.r), c2: Math.max(a.c, b.c), r2: Math.max(a.r, b.r) };
}

export const rangeRows = (r: CellRange) => r.r2 - r.r1 + 1;
export const rangeCols = (r: CellRange) => r.c2 - r.c1 + 1;
export const rangeCells = (r: CellRange) => rangeRows(r) * rangeCols(r);

export function cellName(c: number, r: number): string {
  return `${numberToCol(c)}${r}`;
}

/** "Tasks!A2:C4". With `forGoogle`, the tab is always quoted. */
export function formatRange(r: CellRange, forGoogle = false): string {
  const tab = forGoogle ? quoteTab(r.tab) : niceTab(r.tab);
  const from = cellName(r.c1, r.r1);
  const to = cellName(r.c2, r.r2);
  return from === to ? `${tab}!${from}` : `${tab}!${from}:${to}`;
}

/** The same block, resized to `rows` x `cols` from its top-left cell. */
export function resizeRange(r: CellRange, rows: number, cols: number): CellRange {
  return { ...r, c2: r.c1 + cols - 1, r2: r.r1 + rows - 1 };
}

// ---------- cell values ----------

export const cellText = (v: unknown): string => (v === undefined || v === null ? "" : String(v));

/**
 * Checks a block of values from a caller: at least one cell, every row the same width, a sensible total
 * size, and only text / numbers / true-false inside. Numbers stay numbers (so a sum still works).
 */
export function normalizeCells(values: unknown, maxCells: number = MAX_WRITE_CELLS): Cell[][] {
  if (!Array.isArray(values) || values.length === 0 || !Array.isArray(values[0]) || values[0].length === 0) {
    throw new ProposalError("values must be a list of rows with at least one cell, like [[\"a\", \"b\"], [\"c\", \"d\"]].");
  }
  const width = (values[0] as unknown[]).length;
  let total = 0;
  const rows = values.map((row, i) => {
    if (!Array.isArray(row) || row.length !== width) {
      throw new ProposalError(
        `Every row must have the same number of cells. Row 1 has ${width}, row ${i + 1} has ${Array.isArray(row) ? row.length : 0}.`
      );
    }
    return row.map((v): Cell => {
      total++;
      if (v === null || v === undefined) return "";
      if (typeof v === "number") {
        if (!Number.isFinite(v)) throw new ProposalError("Numbers must be finite.");
        return v;
      }
      if (typeof v === "boolean") return v;
      if (typeof v === "string") {
        if (v.length > MAX_CELL_CHARS) throw new ProposalError(`One cell has ${v.length} characters. The limit is ${MAX_CELL_CHARS}.`);
        return v;
      }
      throw new ProposalError("Cells can only hold text, numbers or true/false.");
    });
  });
  if (total > maxCells) {
    throw new ProposalError(`That is ${total} cells. The limit is ${maxCells} per change, so split it into smaller pieces.`);
  }
  return rows;
}

/** The existing cells as text, filled out to exactly `rows` x `cols` (Google leaves trailing empties out). */
export function padToRect(values: unknown[][] | null | undefined, rows: number, cols: number): string[][] {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => cellText(values?.[r]?.[c]))
  );
}

/** A fingerprint of a block of cells. If anything inside changes, so does this. */
export function hashCells(cells: string[][]): string {
  return createHash("sha256").update(JSON.stringify(cells)).digest("hex").slice(0, 32);
}
