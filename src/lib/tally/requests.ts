/**
 * The questions this app asks Tally, written as Tally's XML requests. Read-only: every request is an Export,
 * never an Import, so nothing here can change a book.
 */

export const escapeXml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2025-04-01 -> "1-Apr-2025", the date form Tally's own documentation uses in requests. */
export function tallyDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d}-${MONTHS[m - 1]}-${y}`;
}

/** The Indian financial year (1 April to 31 March) that a date falls in: the day it starts. */
export function financialYearStart(asOn: string): string {
  const [y, m] = asOn.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

export type CollectionRequest = {
  /** The collection's name. For a request with `type` it is also the name given to the inline definition. */
  id: string;
  /** The company to read. Left out only for questions that aren't about one company (the company list). */
  company?: string;
  /** The kind of object to list (Ledger, Group, StockItem, Company). Left out to ask for a built-in collection by its name. */
  type?: string;
  /** The facts wanted about each object. */
  fetch?: string[];
  from?: string;
  to?: string;
};

export function collectionRequest(r: CollectionRequest): string {
  const vars = [
    "<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>",
    r.company ? `<SVCURRENTCOMPANY>${escapeXml(r.company)}</SVCURRENTCOMPANY>` : "",
    r.from ? `<SVFROMDATE TYPE="Date">${tallyDate(r.from)}</SVFROMDATE>` : "",
    r.to ? `<SVTODATE TYPE="Date">${tallyDate(r.to)}</SVTODATE>` : "",
  ].join("");

  const definition = r.type
    ? `<TDL><TDLMESSAGE><COLLECTION NAME="${escapeXml(r.id)}" ISMODIFY="No"><TYPE>${escapeXml(r.type)}</TYPE>` +
      `${r.fetch?.length ? `<FETCH>${r.fetch.map(escapeXml).join(",")}</FETCH>` : ""}</COLLECTION></TDLMESSAGE></TDL>`
    : "";

  return (
    `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE>` +
    `<ID>${escapeXml(r.id)}</ID></HEADER><BODY><DESC><STATICVARIABLES>${vars}</STATICVARIABLES>${definition}</DESC></BODY></ENVELOPE>`
  );
}
