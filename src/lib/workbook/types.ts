/** An Excel file or Google Sheet as the app holds it: plain values only. Safe to import in the browser. */

export type Cell = string | number | boolean | null;
/** `rows[0]` is row 1 in Excel. Empty rows are kept (as []) so row numbers always match what the owner sees. */
export type Tab = { name: string; rows: Cell[][]; hidden?: boolean };
export type Workbook = { name: string; tabs: Tab[] };

export const FILE_TYPES = ".xlsx,.xls,.xlsm,.xlsb,.ods,.csv";
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
/** The file's values travel with each question, and Vercel takes 4.5 MB a request. */
export const MAX_WORKBOOK_BYTES = 3_500_000;
const MAX_TABS = 100;

/** Checks what a browser sent. Null if it isn't a workbook. */
export function cleanWorkbook(raw: unknown): Workbook | null {
  if (!raw || typeof raw !== "object") return null;
  const { name, tabs } = raw as { name?: unknown; tabs?: unknown };
  if (typeof name !== "string" || !Array.isArray(tabs) || tabs.length === 0 || tabs.length > MAX_TABS) return null;
  const clean: Tab[] = [];
  for (const tab of tabs as { name?: unknown; rows?: unknown; hidden?: unknown }[]) {
    if (!tab || typeof tab.name !== "string" || !Array.isArray(tab.rows)) return null;
    for (const row of tab.rows as unknown[]) {
      if (!Array.isArray(row)) return null;
      for (const c of row as unknown[]) if (c !== null && typeof c !== "string" && typeof c !== "number" && typeof c !== "boolean") return null;
    }
    clean.push({ name: tab.name.slice(0, 200), rows: tab.rows as Cell[][], ...(tab.hidden === true ? { hidden: true } : {}) });
  }
  return { name: name.slice(0, 200), tabs: clean };
}
