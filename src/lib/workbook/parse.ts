/** Turns an Excel, OpenDocument or CSV file into plain values. Runs in the browser: the file itself is never uploaded. */
import * as XLSX from "xlsx";
import type { Cell, Tab, Workbook } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");

/** Excel keeps a date as a day count. Written out as 2026-12-29 so no time zone can move it by a day. */
function dateText(serial: number, date1904: boolean): string | null {
  const d = XLSX.SSF.parse_date_code(serial, { date1904 }) as { y: number; m: number; d: number; H: number; M: number } | null;
  if (!d) return null;
  const time = d.H || d.M ? `${pad(d.H)}:${pad(d.M)}` : "";
  if (serial < 1) return time || "00:00";
  return `${d.y}-${pad(d.m)}-${pad(d.d)}${time ? ` ${time}` : ""}`;
}

function value(cell: XLSX.CellObject, date1904: boolean): Cell {
  if (cell.t === "e") return cell.w ?? "#ERROR";
  if (cell.t === "n" && typeof cell.v === "number") {
    if (cell.z && XLSX.SSF.is_date(String(cell.z))) return dateText(cell.v, date1904) ?? cell.v;
    return cell.v;
  }
  if (typeof cell.v === "string") return cell.v.trim() || null;
  return typeof cell.v === "boolean" ? cell.v : null;
}

export function parseWorkbook(data: ArrayBuffer | Uint8Array, name: string): Workbook {
  // In a CSV everything stays as written: guessing would read 05/12/2026 the American way, as 12 May.
  const csv = /\.csv$/i.test(name);
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const book = csv
    ? XLSX.read(new TextDecoder().decode(bytes), { type: "string", raw: true })
    : XLSX.read(bytes, { type: "array", cellNF: true, cellHTML: false });
  const date1904 = Boolean(book.Workbook?.WBProps?.date1904);

  const tabs = book.SheetNames.map((tabName, i): Tab => {
    const sheet = book.Sheets[tabName];
    const rows: Cell[][] = [];
    // Only cells that exist are visited, so a sheet "formatted" down to row 1,048,576 costs nothing.
    for (const address of Object.keys(sheet)) {
      if (address.startsWith("!")) continue;
      const v = value(sheet[address] as XLSX.CellObject, date1904);
      if (v === null) continue;
      const { r, c } = XLSX.utils.decode_cell(address);
      while (rows.length <= r) rows.push([]);
      while (rows[r].length < c) rows[r].push(null);
      rows[r][c] = v;
    }
    return { name: tabName, rows, ...(book.Workbook?.Sheets?.[i]?.Hidden ? { hidden: true } : {}) };
  });
  return { name, tabs };
}
