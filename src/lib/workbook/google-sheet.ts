/** The Google Sheets in the owner's account: finding one by name, and reading a whole one into the same shape as an opened Excel file. */
import type { drive_v3, sheets_v4 } from "googleapis";
import { driveClient, sheetsClient } from "@/lib/google";
import { toConnectionError } from "@/lib/google-errors";
import { ProposalError } from "@/lib/edits/errors";
import { guarded, httpStatus } from "@/lib/edits/guard";
import { resolveSpreadsheetId } from "@/lib/edits/sheet-edits";
import { type Cell, type Tab, type Workbook } from "./types";

/** Empty cells count too: Google sends something for each one, and the server has to hold it all. */
const MAX_GRID_CELLS = 1_000_000;
const MAX_LISTED = 3000;
const INDIA_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
const TOO_BIG = "That sheet is too big to go through whole. Read the part that is needed with read_sheet_range, and say that totals over the whole sheet can't be worked out.";

const pad = (n: number) => String(n).padStart(2, "0");

/** Google counts days from 30 December 1899. Written out the same way as dates from an Excel file. */
function dateText(serial: number, type: string): string {
  const minutes = Math.floor(Math.round(serial * 86_400) / 60);
  // A length of time can be longer than a day: 26:30 stays 26:30.
  if (type === "TIME" && serial >= 0) return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  const d = new Date(Date.UTC(1899, 11, 30) + minutes * 60_000);
  if (Number.isNaN(d.getTime())) return String(serial);
  const [day, time] = d.toISOString().split("T");
  return time.startsWith("00:00") ? day : `${day} ${time.slice(0, 5)}`;
}

const ERRORS: Record<string, string> = { DIVIDE_BY_ZERO: "#DIV/0!", REF: "#REF!", VALUE: "#VALUE!", NAME: "#NAME?", NUM: "#NUM!", N_A: "#N/A", NULL_VALUE: "#NULL!" };

function value(cell: sheets_v4.Schema$CellData): Cell {
  const v = cell.effectiveValue;
  if (!v) return null;
  if (v.errorValue) return ERRORS[v.errorValue.type ?? ""] ?? "#ERROR";
  if (typeof v.numberValue === "number") {
    const type = cell.effectiveFormat?.numberFormat?.type ?? "";
    return ["DATE", "TIME", "DATE_TIME"].includes(type) ? dateText(v.numberValue, type) : v.numberValue;
  }
  if (typeof v.stringValue === "string") return v.stringValue.trim() || null;
  return v.boolValue ?? null;
}

function rowsOf(sheet: sheets_v4.Schema$Sheet): Cell[][] {
  const rows = (sheet.data?.[0]?.rowData ?? []).map((r) => {
    const row = (r.values ?? []).map(value);
    while (row.length && row[row.length - 1] === null) row.pop();
    return row;
  });
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows;
}

function plain(e: unknown): Error {
  if (e instanceof ProposalError) return e;
  const status = httpStatus(e);
  const message = e instanceof Error ? e.message : "";
  if (status === 404 || (status === 403 && /caller does not have permission/i.test(message))) {
    return new ProposalError("That sheet can't be opened. It may have been deleted, or it isn't shared with the Google account connected in Setup.");
  }
  if (status === 400 && /not supported for this document/i.test(message)) {
    return new ProposalError("That is an Excel file kept in Google Drive. Open it there and choose File, then Save as Google Sheets. Then ask again.");
  }
  return toConnectionError(e, "Google Sheets");
}

/** Every sheet the account can open, last changed first. `name` keeps those with all of its words in their name. */
export async function listGoogleSheets({ name = "", limit = 30 }: { name?: string; limit?: number } = {}) {
  const files = await guarded("Google Drive", async () => {
    const found: drive_v3.Schema$File[] = [];
    let pageToken: string | undefined;
    // Google's own name search only matches the start of a word, so the names are compared here instead.
    do {
      const { data }: { data: drive_v3.Schema$FileList } = await driveClient().files.list({
        q: "mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
        orderBy: "modifiedTime desc",
        pageSize: 1000,
        pageToken,
        fields: "nextPageToken,files(id,name,modifiedTime,ownedByMe,owners(displayName))",
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      found.push(...(data.files ?? []));
      pageToken = data.nextPageToken ?? undefined;
    } while (pageToken && found.length < MAX_LISTED);
    return found;
  });
  const words = name.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean);
  const matching = files.filter((f) => words.every((w) => (f.name ?? "").normalize("NFC").toLowerCase().includes(w)));
  return {
    total: matching.length,
    sheets: matching.slice(0, limit).map((f) => ({
      name: (f.name ?? "").slice(0, 200),
      spreadsheet_id: f.id ?? "",
      last_changed: f.modifiedTime ? INDIA_DAY.format(new Date(f.modifiedTime)) : null,
      ...(f.ownedByMe === false ? { shared_by: f.owners?.[0]?.displayName?.slice(0, 100) ?? "someone else" } : {}),
    })),
    ...(matching.length > limit ? { more: "Only the most recently changed are shown. Pass a name to narrow it down." } : {}),
    ...(words.length && !matching.length ? { hint: "No sheet has that name. It may be spelled differently or in another script: list without a name and look for a close match." } : {}),
  };
}

export async function openGoogleSheet(sheet?: string): Promise<Workbook> {
  const spreadsheetId = await resolveSpreadsheetId(sheet);
  try {
    const { spreadsheets } = sheetsClient();
    // The size first: a huge sheet is refused before any of it is fetched.
    const info = await spreadsheets.get({ spreadsheetId, fields: "sheets.properties(sheetType,gridProperties(rowCount,columnCount))" });
    const grids = (info.data.sheets ?? []).filter((s) => (s.properties?.sheetType ?? "GRID") === "GRID");
    const cells = grids.reduce((n, s) => n + (s.properties?.gridProperties?.rowCount ?? 0) * (s.properties?.gridProperties?.columnCount ?? 0), 0);
    if (cells > MAX_GRID_CELLS) throw new ProposalError(TOO_BIG);

    const res = await spreadsheets.get({
      spreadsheetId,
      fields: "properties.title,sheets(properties(title,hidden,sheetType),data.rowData.values(effectiveValue,effectiveFormat.numberFormat.type))",
    });
    const tabs = (res.data.sheets ?? [])
      .filter((s) => (s.properties?.sheetType ?? "GRID") === "GRID") // a chart on its own tab has no cells
      .map((s): Tab => ({ name: s.properties?.title ?? "", rows: rowsOf(s), ...(s.properties?.hidden ? { hidden: true } : {}) }));
    if (!tabs.some((t) => t.rows.length)) throw new ProposalError("That sheet is empty.");
    return { name: (res.data.properties?.title ?? "Google Sheet").slice(0, 200), tabs };
  } catch (e) {
    throw plain(e);
  }
}
