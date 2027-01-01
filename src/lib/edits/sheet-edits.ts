/**
 * Spreadsheet edits for any sheet the owner's Google account can open: look at it, propose changing,
 * adding to or clearing cells, and (only after the owner approved) do it. The propose functions never write.
 *
 * Safety rules baked in here:
 *  - every write names its tab and an exact block of cells (no "whole column" or "first tab by default")
 *  - at most 500 cells are written, and the values must match the block's size
 *  - text is stored exactly as given unless formulas are asked for; formulas that fetch web addresses are refused
 *  - the cells are re-read when approving, and the change is refused if they moved on since it was proposed
 */
import { sheetsClient } from "@/lib/google";
import { toConnectionError } from "@/lib/google-errors";
import { count } from "@/lib/format";
import { getTrackerSheetId } from "@/lib/settings";
import {
  MAX_CLEAR_CELLS,
  cellText,
  checkTabName,
  formatRange,
  hashCells,
  niceTab,
  normalizeCells,
  numberToCol,
  padToRect,
  parseBoundedRange,
  quoteTab,
  rangeCells,
  rangeCols,
  rangeRows,
  resizeRange,
  splitTab,
  type Cell,
  type CellRange,
} from "@/lib/edits/a1";
import { ProposalError, clip } from "@/lib/edits/errors";
import { guarded, httpStatus } from "@/lib/edits/guard";
import type { Handler, Outcome, Proposed } from "@/lib/edits/types";
import {
  asPayload,
  type Grid,
  type NewProposal,
  type Preview,
  type SheetAppendPayload,
  type SheetClearPayload,
  type SheetUpdatePayload,
} from "@/lib/proposals";

const SERVICE = "Google Sheets";
const SPREADSHEET_ID = /^[A-Za-z0-9_-]{20,128}$/;
const MAX_READ_CELLS = 2000;
const GRID_ROWS = 25;
const GRID_COLUMNS = 10;

// ---------- which spreadsheet ----------

/** Accepts a spreadsheet id or its full web address. With nothing given, uses the tracker sheet. */
export async function resolveSpreadsheetId(input?: string): Promise<string> {
  const raw = (input ?? "").trim();
  if (!raw) {
    const tracker = await getTrackerSheetId().catch(() => null);
    if (!tracker) {
      throw new ProposalError(
        "No spreadsheet was given and the tracker sheet isn't set up yet. Pass spreadsheet_id (the long id in the sheet's web address, or the whole link)."
      );
    }
    return tracker;
  }
  const id = /\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/.exec(raw)?.[1] ?? raw;
  if (!SPREADSHEET_ID.test(id)) {
    throw new ProposalError("That doesn't look like a spreadsheet id. Pass the long id from the sheet's address, or the whole link.");
  }
  return id;
}

function sheetError(e: unknown): never {
  const status = httpStatus(e);
  const message = e instanceof Error ? e.message : "";
  if (status === 404) {
    throw new ProposalError("No spreadsheet with that id was found, or it isn't shared with the connected Google account.");
  }
  if (status === 403 && /permission|not have/i.test(message) && !/scope/i.test(message)) {
    throw new ProposalError("The connected Google account isn't allowed to open that spreadsheet.");
  }
  if (status === 400 && /unable to parse range|range/i.test(message)) {
    throw new ProposalError("Couldn't use that range. Check the tab name and the cells, for example Tasks!A1:H20.");
  }
  throw toConnectionError(e, SERVICE);
}

// ---------- looking at a spreadsheet ----------

type TabInfo = { id: number; name: string; rows: number; columns: number };
type SheetInfo = { id: string; title: string; tabs: TabInfo[] };

async function loadInfo(spreadsheetId: string): Promise<SheetInfo> {
  try {
    const res = await sheetsClient().spreadsheets.get({
      spreadsheetId,
      fields: "spreadsheetId,properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))",
    });
    return {
      id: res.data.spreadsheetId ?? spreadsheetId,
      title: res.data.properties?.title ?? "Untitled spreadsheet",
      tabs: (res.data.sheets ?? []).map((s) => ({
        id: s.properties?.sheetId ?? 0,
        name: s.properties?.title ?? "",
        rows: s.properties?.gridProperties?.rowCount ?? 0,
        columns: s.properties?.gridProperties?.columnCount ?? 0,
      })),
    };
  } catch (e) {
    return sheetError(e);
  }
}

/** Finds a tab by name (an exact match wins, otherwise ignoring case). The name Google uses is returned. */
function findTab(info: SheetInfo, name: string): TabInfo {
  const tab = info.tabs.find((t) => t.name === name) ?? info.tabs.find((t) => t.name.toLowerCase() === name.toLowerCase());
  if (!tab) {
    const names = info.tabs.slice(0, 12).map((t) => `"${clip(t.name, 40)}"`).join(", ");
    throw new ProposalError(`There is no tab called "${clip(name, 60)}" in "${clip(info.title, 60)}". Its tabs are: ${names || "(none)"}.`);
  }
  return tab;
}

const sheetUrl = (info: SheetInfo, tab?: TabInfo, a1?: string) =>
  `https://docs.google.com/spreadsheets/d/${info.id}/edit${tab ? `#gid=${tab.id}${a1 ? `&range=${encodeURIComponent(a1)}` : ""}` : ""}`;

/** Title and tabs of a spreadsheet, for the assistant to read before proposing anything. */
export async function getSpreadsheetInfo(spreadsheetId?: string) {
  const info = await guarded(SERVICE, async () => loadInfo(await resolveSpreadsheetId(spreadsheetId)));
  return {
    spreadsheet_id: info.id,
    title: info.title,
    url: sheetUrl(info),
    tabs: info.tabs.map((t) => ({ name: t.name, rows: t.rows, columns: t.columns })),
  };
}

/** Reads cells. Unlike a write, a read may use a whole column or row (A:C, 2:10). */
export async function readSheetRange(input: { spreadsheet_id?: string; range: string; formulas?: boolean }) {
  const spreadsheetId = await resolveSpreadsheetId(input.spreadsheet_id);
  const { tab, ref } = splitTab(input.range);
  if (!tab) throw new ProposalError(`Say which tab to read, like Tasks!A1:H20. "${clip(input.range)}" has no tab name.`);
  if (!/^[A-Za-z0-9$:]{1,40}$/.test(ref)) {
    throw new ProposalError(`"${clip(ref)}" isn't a cell range. Use something like A1:H20, A:C or 2:10.`);
  }
  const res = await guarded(SERVICE, async () => {
    try {
      return await sheetsClient().spreadsheets.values.get({
        spreadsheetId,
        range: `${quoteTab(tab)}!${ref}`,
        valueRenderOption: input.formulas ? "FORMULA" : "FORMATTED_VALUE",
      });
    } catch (e) {
      return sheetError(e);
    }
  });

  // Cap the size of what is handed back, keeping whole rows.
  const all = res.data.values ?? [];
  const values: unknown[][] = [];
  let cells = 0;
  for (const row of all) {
    if (cells + row.length > MAX_READ_CELLS && values.length > 0) break;
    values.push(row);
    cells += row.length;
  }
  return {
    spreadsheet_id: spreadsheetId,
    range: res.data.range ?? input.range,
    values,
    rows: values.length,
    truncated: values.length < all.length,
  };
}

// ---------- formulas ----------

// Formulas that reach out to a web address can leak the sheet's contents inside that address.
const WEB_FORMULAS = /\b(IMPORTDATA|IMPORTXML|IMPORTHTML|IMPORTFEED|IMAGE)\s*\(/i;
const RISKY_FORMULAS = /\b(IMPORTRANGE|HYPERLINK)\s*\(/i;

/** Warnings about how the values will be stored. Refuses formulas that fetch from the web. */
function checkFormulas(values: Cell[][], interpret: boolean): string[] {
  let formulas = 0;
  let risky = 0;
  values.forEach((row, i) =>
    row.forEach((v, j) => {
      if (typeof v !== "string" || !v.startsWith("=")) return;
      formulas++;
      if (interpret && WEB_FORMULAS.test(v)) {
        throw new ProposalError(
          `The cell in row ${i + 1}, column ${j + 1} uses a formula that fetches from the web (${v.match(WEB_FORMULAS)?.[1]}). Those aren't allowed here, because they can leak sheet contents. Type it into the sheet yourself if you need it.`
        );
      }
      if (interpret && RISKY_FORMULAS.test(v)) risky++;
    })
  );
  const warnings: string[] = [];
  if (interpret) {
    warnings.push("Text that looks like a number, date or formula is converted, as if typed into the sheet.");
    if (formulas) warnings.push(`${count(formulas, "cell")} will be calculated as formulas.`);
    if (risky) warnings.push(`${count(risky, "formula")} pull in other data or links (IMPORTRANGE / HYPERLINK). Check them.`);
  } else if (formulas) {
    warnings.push(`${count(formulas, "cell")} start with "=" and will be saved as plain text, not calculated.`);
  }
  return warnings;
}

const valueInputOption = (formulas: boolean) => (formulas ? "USER_ENTERED" : "RAW");

// ---------- a grid for the review page ----------

type GridMode = "update" | "clear";

function gridFor(rect: CellRange, before: string[][], after: string[][], mode: GridMode): Grid {
  const rows = Math.min(before.length, GRID_ROWS);
  const cols = Math.min(rangeCols(rect), GRID_COLUMNS);
  return {
    corner: "Row",
    columns: Array.from({ length: cols }, (_, j) => numberToCol(rect.c1 + j)),
    hiddenRows: Math.max(0, before.length - rows),
    hiddenColumns: Math.max(0, rangeCols(rect) - cols),
    rows: Array.from({ length: rows }, (_, i) => ({
      label: String(rect.r1 + i),
      cells: Array.from({ length: cols }, (_, j) => {
        const was = before[i][j];
        const now = after[i][j];
        if (mode === "clear") return was === "" ? { text: "", status: "same" as const } : { text: "", was, status: "removed" as const };
        if (was === now) return { text: now, status: "same" as const };
        return { text: now, ...(was !== "" ? { was } : {}), status: "changed" as const };
      }),
    })),
  };
}

function countChanged(before: string[][], after: string[][]): number {
  let n = 0;
  before.forEach((row, i) => row.forEach((was, j) => (was !== after[i][j] ? n++ : 0)));
  return n;
}

// ---------- update ----------

type RangeLive = { info: SheetInfo; tab: TabInfo; rect: CellRange; before: string[][] };

/** Reads the block of cells the way a person would see the contents (formulas as formulas). */
async function readBlock(spreadsheetId: string, range: string): Promise<RangeLive> {
  if (!SPREADSHEET_ID.test(spreadsheetId)) throw new ProposalError("That isn't a valid spreadsheet id.");
  const wanted = parseBoundedRange(range);
  const info = await loadInfo(spreadsheetId);
  const tab = findTab(info, wanted.tab);
  const rect: CellRange = { ...wanted, tab: tab.name };
  try {
    const res = await sheetsClient().spreadsheets.values.get({
      spreadsheetId,
      range: formatRange(rect, true),
      valueRenderOption: "FORMULA",
    });
    return { info, tab, rect, before: padToRect(res.data.values, rangeRows(rect), rangeCols(rect)) };
  } catch (e) {
    return sheetError(e);
  }
}

export type SheetUpdateInput = {
  spreadsheet_id?: string;
  range: string;
  values: unknown;
  interpret_formulas?: boolean;
  note?: string;
};

/** The block of cells a set of values will land on. A single cell means "start here"; a block must match exactly. */
function targetRect(range: string, values: Cell[][]): CellRange {
  const rect = parseBoundedRange(range);
  const rows = values.length;
  const cols = values[0].length;
  if (rangeCells(rect) === 1) return resizeRange(rect, rows, cols);
  if (rangeRows(rect) !== rows || rangeCols(rect) !== cols) {
    throw new ProposalError(
      `The range ${formatRange(rect)} covers ${rangeRows(rect)} rows × ${rangeCols(rect)} columns, but you sent ${rows} rows × ${cols} columns. Make them match, or give only the top-left cell (like ${formatRange(resizeRange(rect, 1, 1))}) and it will be sized to your values.`
    );
  }
  return rect;
}

export async function proposeSheetUpdate(input: SheetUpdateInput): Promise<Proposed> {
  const spreadsheetId = await resolveSpreadsheetId(input.spreadsheet_id);
  const values = normalizeCells(input.values);
  const formulas = input.interpret_formulas === true;
  checkFormulas(values, formulas);
  const rect = targetRect(input.range, values);

  const live = await guarded(SERVICE, () => readBlock(spreadsheetId, formatRange(rect)));
  const after = values.map((r) => r.map(cellText));
  if (countChanged(live.before, after) === 0) {
    throw new ProposalError("Nothing would change: those cells already contain these values.");
  }
  const proposal: NewProposal = {
    kind: "sheet_update",
    spreadsheetId,
    range: formatRange(live.rect),
    values,
    formulas,
    baseline: hashCells(live.before),
    ...(input.note ? { note: clip(input.note, 300) } : {}),
  };
  return { proposal, preview: sheetUpdate.preview(asPayload<SheetUpdatePayload>(proposal), live) };
}

const STALE_CELLS =
  "Those cells were changed after this edit was proposed, so applying it could overwrite someone's work. Nothing was changed. Ask for the edit again.";

export const sheetUpdate: Handler<SheetUpdatePayload, RangeLive> = {
  staleMessage: STALE_CELLS,
  read: (p) => guarded(SERVICE, () => readBlock(p.spreadsheetId, p.range)),
  baseline: (live) => hashCells(live.before),

  preview(p, live): Preview {
    const after = p.values.map((r) => r.map(cellText));
    const changed = countChanged(live.before, after);
    const where = formatRange(live.rect);
    return {
      area: "tracker",
      action: "update",
      title: "Change cells in a spreadsheet",
      subject: `${where} in "${clip(live.info.title, 60)}"`,
      summary: `Change ${count(changed, "cell")} in ${where} of "${clip(live.info.title, 60)}".`,
      confirmLabel: "Approve change",
      destructive: false,
      fields: [],
      blocks: [],
      grid: gridFor(live.rect, live.before, after, "update"),
      warnings: checkFormulas(p.values, p.formulas),
      note: p.note,
    };
  },

  async write(p, live): Promise<Outcome> {
    const res = await guarded(SERVICE, async () => {
      try {
        return await sheetsClient().spreadsheets.values.update({
          spreadsheetId: p.spreadsheetId,
          range: formatRange(live.rect, true),
          valueInputOption: valueInputOption(p.formulas),
          requestBody: { values: p.values },
        });
      } catch (e) {
        return sheetError(e);
      }
    });
    const where = formatRange(live.rect);
    return {
      title: "Cells updated",
      message: `Updated ${count(res.data.updatedCells ?? rangeCells(live.rect), "cell")} in ${where}.`,
      link: { label: "Open the sheet", href: sheetUrl(live.info, live.tab, `${numberToCol(live.rect.c1)}${live.rect.r1}`) },
    };
  },
};

// ---------- clear ----------

export async function proposeSheetClear(input: { spreadsheet_id?: string; range: string; note?: string }): Promise<Proposed> {
  const spreadsheetId = await resolveSpreadsheetId(input.spreadsheet_id);
  const rect = parseBoundedRange(input.range);
  if (rangeCells(rect) > MAX_CLEAR_CELLS) {
    throw new ProposalError(`That block has ${rangeCells(rect)} cells. Clear at most ${MAX_CLEAR_CELLS} at a time.`);
  }
  const live = await guarded(SERVICE, () => readBlock(spreadsheetId, formatRange(rect)));
  if (live.before.every((row) => row.every((c) => c === ""))) {
    throw new ProposalError("Nothing to clear: those cells are already empty.");
  }
  const proposal: NewProposal = {
    kind: "sheet_clear",
    spreadsheetId,
    range: formatRange(live.rect),
    baseline: hashCells(live.before),
    ...(input.note ? { note: clip(input.note, 300) } : {}),
  };
  return { proposal, preview: sheetClear.preview(asPayload<SheetClearPayload>(proposal), live) };
}

export const sheetClear: Handler<SheetClearPayload, RangeLive> = {
  staleMessage: STALE_CELLS,
  read: (p) => guarded(SERVICE, () => readBlock(p.spreadsheetId, p.range)),
  baseline: (live) => hashCells(live.before),

  preview(p, live): Preview {
    const filled = live.before.flat().filter((c) => c !== "").length;
    const where = formatRange(live.rect);
    const empty = live.before.map((row) => row.map(() => ""));
    return {
      area: "tracker",
      action: "clear",
      title: "Clear cells in a spreadsheet",
      subject: `${where} in "${clip(live.info.title, 60)}"`,
      summary: `Erase ${count(filled, "filled cell")} in ${where} of "${clip(live.info.title, 60)}".`,
      confirmLabel: "Clear cells",
      destructive: true,
      fields: [],
      blocks: [],
      grid: gridFor(live.rect, live.before, empty, "clear"),
      warnings: ["The values are erased. Formatting stays. Google Sheets' version history can bring them back."],
      note: p.note,
    };
  },

  async write(p, live): Promise<Outcome> {
    await guarded(SERVICE, async () => {
      try {
        return await sheetsClient().spreadsheets.values.clear({
          spreadsheetId: p.spreadsheetId,
          range: formatRange(live.rect, true),
        });
      } catch (e) {
        return sheetError(e);
      }
    });
    return {
      title: "Cells cleared",
      message: `Cleared ${formatRange(live.rect)}.`,
      link: { label: "Open the sheet", href: sheetUrl(live.info, live.tab, `${numberToCol(live.rect.c1)}${live.rect.r1}`) },
    };
  },
};

// ---------- append ----------

type AppendLive = { info: SheetInfo; tab: TabInfo; header: string[] };

async function readAppendTarget(spreadsheetId: string, tabName: string): Promise<AppendLive> {
  if (!SPREADSHEET_ID.test(spreadsheetId)) throw new ProposalError("That isn't a valid spreadsheet id.");
  checkTabName(tabName);
  const info = await loadInfo(spreadsheetId);
  const tab = findTab(info, tabName);
  try {
    const res = await sheetsClient().spreadsheets.values.get({ spreadsheetId, range: `${quoteTab(tab.name)}!1:1` });
    return { info, tab, header: (res.data.values?.[0] ?? []).map(cellText) };
  } catch (e) {
    return sheetError(e);
  }
}

export async function proposeSheetAppend(input: {
  spreadsheet_id?: string;
  tab: string;
  values: unknown;
  interpret_formulas?: boolean;
  note?: string;
}): Promise<Proposed> {
  const spreadsheetId = await resolveSpreadsheetId(input.spreadsheet_id);
  const tab = checkTabName(input.tab);
  const values = normalizeCells(input.values);
  const formulas = input.interpret_formulas === true;
  checkFormulas(values, formulas);
  const live = await guarded(SERVICE, () => readAppendTarget(spreadsheetId, tab));
  const proposal: NewProposal = {
    kind: "sheet_append",
    spreadsheetId,
    tab: live.tab.name,
    values,
    formulas,
    ...(input.note ? { note: clip(input.note, 300) } : {}),
  };
  return { proposal, preview: sheetAppend.preview(asPayload<SheetAppendPayload>(proposal), live) };
}

export const sheetAppend: Handler<SheetAppendPayload, AppendLive> = {
  staleMessage: "The sheet changed since this was proposed. Nothing was added. Ask for it again.",
  read: (p) => guarded(SERVICE, () => readAppendTarget(p.spreadsheetId, p.tab)),
  baseline: () => "", // adding rows at the bottom can't overwrite anything, so there is nothing to compare

  preview(p, live): Preview {
    const rows = p.values.length;
    const width = p.values[0].length;
    const shownRows = Math.min(rows, GRID_ROWS);
    const shownCols = Math.min(width, GRID_COLUMNS);
    const warnings = checkFormulas(p.values, p.formulas);
    if (live.header.length > 0 && width > live.header.length) {
      warnings.push(`These rows have ${width} columns but the header row has only ${live.header.length}.`);
    }
    return {
      area: "tracker",
      action: "append",
      title: "Add rows to a spreadsheet",
      subject: `${niceTab(live.tab.name)} in "${clip(live.info.title, 60)}"`,
      summary: `Add ${count(rows, "row")} to the bottom of "${clip(live.tab.name, 40)}" in "${clip(live.info.title, 60)}".`,
      confirmLabel: "Add rows",
      destructive: false,
      fields: [],
      blocks: [],
      grid: {
        corner: "",
        columns: Array.from({ length: shownCols }, (_, j) => live.header[j] || numberToCol(j + 1)),
        hiddenRows: rows - shownRows,
        hiddenColumns: width - shownCols,
        rows: p.values.slice(0, shownRows).map((row) => ({
          label: "New",
          cells: row.slice(0, shownCols).map((v) => ({ text: cellText(v), status: "added" as const })),
        })),
      },
      warnings,
      note: p.note,
    };
  },

  async write(p, live): Promise<Outcome> {
    const res = await guarded(SERVICE, async () => {
      try {
        return await sheetsClient().spreadsheets.values.append({
          spreadsheetId: p.spreadsheetId,
          range: `${quoteTab(live.tab.name)}!A:A`,
          valueInputOption: valueInputOption(p.formulas),
          insertDataOption: "INSERT_ROWS",
          requestBody: { values: p.values },
        });
      } catch (e) {
        return sheetError(e);
      }
    });
    const rows = res.data.updates?.updatedRows ?? p.values.length;
    return {
      title: "Rows added",
      message: `Added ${count(rows, "row")} to "${clip(live.tab.name, 40)}".`,
      link: { label: "Open the sheet", href: sheetUrl(live.info, live.tab) },
    };
  },
};

