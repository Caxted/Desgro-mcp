import { sheetsClient } from "@/lib/google";
import { TRACKER_NOT_SET_MESSAGE, getTrackerSheetId } from "@/lib/settings";
import { TABS, TabName } from "@/lib/sheet-schema";

async function sheetId(): Promise<string> {
  const id = await getTrackerSheetId();
  if (!id) throw new Error(TRACKER_NOT_SET_MESSAGE);
  return id;
}

export type Row = Record<string, string> & { _row: number };

/** Reads every data row of a tab as an object keyed by its header row. */
export async function readTab(tab: TabName): Promise<Row[]> {
  const headers = TABS[tab] as readonly string[];
  const sheets = sheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: await sheetId(),
    range: `${tab}!A2:${colLetter(headers.length)}`,
  });
  const values = res.data.values ?? [];
  return values.map((line, i) => {
    const obj: Row = { _row: i + 2 } as Row; // +2: 1-indexed, header is row 1
    headers.forEach((h, idx) => {
      obj[h] = line[idx] ?? "";
    });
    return obj;
  });
}

/** Appends one new row, filling columns in schema order. */
export async function appendRow(
  tab: TabName,
  data: Record<string, string>
): Promise<void> {
  const headers = TABS[tab] as readonly string[];
  const sheets = sheetsClient();
  const row = headers.map((h) => data[h] ?? "");
  await sheets.spreadsheets.values.append({
    spreadsheetId: await sheetId(),
    range: `${tab}!A:A`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [row] },
  });
}

/** Overwrites one existing row (by its real sheet row number) in place. */
export async function updateRow(
  tab: TabName,
  rowNumber: number,
  data: Record<string, string>
): Promise<void> {
  const headers = TABS[tab] as readonly string[];
  const sheets = sheetsClient();
  const row = headers.map((h) => data[h] ?? "");
  await sheets.spreadsheets.values.update({
    spreadsheetId: await sheetId(),
    range: `${tab}!A${rowNumber}:${colLetter(headers.length)}${rowNumber}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [row] },
  });
}

/** Finds one row by its `id` column. */
export async function findById(
  tab: TabName,
  id: string
): Promise<Row | undefined> {
  const rows = await readTab(tab);
  return rows.find((r) => r.id === id);
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

export function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nowStr(): string {
  return new Date().toISOString();
}

function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - m) / 26);
  }
  return s;
}
