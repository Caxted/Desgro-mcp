import { creditPositive, describe, magnitude, round2, type Money } from "./amounts";
import { tallyExport } from "./client";
import { TallyError, type TallyErrorCode } from "./errors";
import { collectionRequest, financialYearStart } from "./requests";
import type { TallyConnection } from "./types";
import { findFirst, firstChild, textOf, type XNode } from "./xml";

/**
 * Reads a company's books from Tally and turns them into the figures people ask for.
 *
 * Tally is asked for three plain lists (ledgers with their closing balance, the group each one sits in, and
 * stock values), and everything else is worked out here. That is deliberate: the shape of a plain list is well
 * known, while Tally's own report formats differ between versions. The price is that totals are computed by
 * this app, so the first time it is connected they should be compared with TallyPrime's own reports.
 *
 * Money is "credit-positive" inside (see amounts.ts) and turned into amount + Dr/Cr only on the way out.
 */

type Conn = Pick<TallyConnection, "url" | "key" | "keyHeader" | "debitIsNegative">;

export type LedgerRow = {
  name: string;
  /** The group the ledger sits in directly. */
  group: string;
  /** That group and every group above it, nearest first (for example Sundry Debtors, Current Assets). */
  chain: string[];
  /** Credit-positive: a credit balance is positive, a debit balance negative. */
  credit: number;
};

export type StockRow = {
  name: string;
  /** The stock group the item sits in directly, and every group above it (nearest first). */
  group: string;
  chain: string[];
  opening: number;
  closing: number;
  /** How many are in stock (null when Tally's quantity couldn't be read), and the unit it is counted in ("Nos"). */
  quantity: number | null;
  unit: string;
};

export type Books = {
  company: string;
  asOn: string;
  fyStart: string;
  ledgers: LedgerRow[];
  /** Stock valuation at the start of the year and at `asOn`, item by item, or null when it couldn't be read. */
  stock: { opening: number; closing: number; items: StockRow[] } | null;
  warnings: string[];
};

// ---------- reading Tally's lists ----------

function objectsOf(envelope: XNode): XNode[] {
  const collection = findFirst(envelope, "COLLECTION");
  return collection ? collection.children : [];
}

export const nameOf = (obj: XNode): string => (obj.attrs.NAME ?? "").trim() || textOf(firstChild(obj, "NAME"));

const NOT_ABOUT_THE_ANSWER: TallyErrorCode[] = ["unreachable", "timeout", "refused", "gateway", "bad_address", "not_tally"];

/** The companies Tally has open. Tries Tally's built-in list first, then a plain list of company names. */
export async function listCompanies(conn: Conn): Promise<string[]> {
  const asks = [collectionRequest({ id: "List of Companies" }), collectionRequest({ id: "DGCompanies", type: "Company", fetch: ["Name"] })];
  let failure: unknown = null;
  for (const xml of asks) {
    try {
      const names = objectsOf(await tallyExport(conn, xml)).map(nameOf).filter(Boolean);
      if (names.length > 0) return [...new Set(names)];
    } catch (e) {
      // A wrong address or key won't be fixed by asking a second way. A question Tally couldn't answer might.
      if (e instanceof TallyError && NOT_ABOUT_THE_ANSWER.includes(e.code)) throw e;
      failure = e;
    }
  }
  if (failure) throw failure;
  return [];
}

async function readLedgers(conn: Conn, company: string, from: string, to: string, warnings: string[], timeoutMs?: number) {
  const envelope = await tallyExport(
    conn,
    collectionRequest({ id: "DGLedgers", company, type: "Ledger", fetch: ["Name", "Parent", "ClosingBalance"], from, to }),
    { company, timeoutMs }
  );
  let unreadable = 0;
  const rows = objectsOf(envelope)
    .map((o) => {
      const raw = textOf(firstChild(o, "CLOSINGBALANCE"));
      let credit = creditPositive(raw, conn.debitIsNegative);
      if (credit === null) {
        unreadable++;
        credit = 0;
      }
      return { name: nameOf(o), parent: textOf(firstChild(o, "PARENT")), credit };
    })
    .filter((r) => r.name);
  if (unreadable > 0) warnings.push(`${unreadable} balance${unreadable === 1 ? "" : "s"} couldn't be read and ${unreadable === 1 ? "was" : "were"} counted as zero.`);
  if (rows.length === 0) warnings.push("Tally returned no ledgers for this company.");
  return rows;
}

/** group name (lower case) -> the group above it, from a list of groups. Top-level groups have no parent. */
export function parentsOf(objects: XNode[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const o of objects) {
    const name = nameOf(o);
    const parent = textOf(firstChild(o, "PARENT"));
    if (name) map.set(name.toLowerCase(), /^primary$/i.test(parent) ? "" : parent);
  }
  return map;
}

async function readGroups(conn: Conn, company: string, timeoutMs?: number): Promise<Map<string, string>> {
  const envelope = await tallyExport(conn, collectionRequest({ id: "DGGroups", company, type: "Group", fetch: ["Name", "Parent"] }), {
    company,
    timeoutMs,
  });
  return parentsOf(objectsOf(envelope));
}

/** "12 Nos" -> 12 and "Nos"; "1,200.50 Kgs" -> 1200.5 and "Kgs". Anything else is "unknown", never a guess. */
export function parseQuantity(raw: string): { quantity: number | null; unit: string } {
  const m = /^\s*(-?[\d,]*\.?\d+)\s*(.*)$/.exec(raw);
  if (!m) return { quantity: null, unit: "" };
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? { quantity: n, unit: m[2].trim().slice(0, 20) } : { quantity: null, unit: "" };
}

export function stockItemsOf(objects: XNode[]): RawStockItem[] {
  return objects
    .map((o) => ({
      name: nameOf(o),
      // An item that sits in no group has Tally's "Primary" as its parent.
      parent: textOf(firstChild(o, "PARENT")).replace(/^primary$/i, ""),
      opening: magnitude(textOf(firstChild(o, "OPENINGVALUE"))) ?? 0,
      closing: magnitude(textOf(firstChild(o, "CLOSINGVALUE"))) ?? 0,
      ...parseQuantity(textOf(firstChild(o, "CLOSINGBALANCE"))),
    }))
    .filter((i) => i.name);
}

async function readStock(conn: Conn, company: string, from: string, to: string, timeoutMs?: number) {
  const envelope = await tallyExport(
    conn,
    collectionRequest({
      id: "DGStock",
      company,
      type: "StockItem",
      fetch: ["Name", "Parent", "OpeningValue", "ClosingValue", "ClosingBalance"],
      from,
      to,
    }),
    { company, timeoutMs }
  );
  return stockItemsOf(objectsOf(envelope));
}

/** stock group name (lower case) -> the group above it, like readGroups does for ledger groups. */
async function readStockGroups(conn: Conn, company: string, timeoutMs?: number): Promise<Map<string, string>> {
  const envelope = await tallyExport(conn, collectionRequest({ id: "DGStockGroups", company, type: "StockGroup", fetch: ["Name", "Parent"] }), {
    company,
    timeoutMs,
  });
  return parentsOf(objectsOf(envelope));
}

function chainOf(parent: string, groups: Map<string, string> | null): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let group = parent;
  while (group && chain.length < 25) {
    const key = group.toLowerCase();
    if (seen.has(key)) break; // a loop in the group tree: stop rather than spin
    seen.add(key);
    chain.push(group);
    group = groups?.get(key) ?? "";
  }
  return chain;
}

export type RawLedger = { name: string; parent: string; credit: number };
export type RawStockItem = { name: string; parent: string; opening: number; closing: number; quantity: number | null; unit: string };

/** Turns Tally's plain lists into a company's books. Used both when this app asks Tally and when Tally sends (see push.ts). */
export function assembleBooks(raw: {
  company: string;
  asOn: string;
  fyStart: string;
  ledgers: RawLedger[];
  groups: Map<string, string> | null;
  stock: RawStockItem[] | null;
  stockGroups: Map<string, string> | null;
  warnings: string[];
}): Books {
  const { company, asOn, fyStart, ledgers, groups, stock, stockGroups, warnings } = raw;
  return {
    company,
    asOn,
    fyStart,
    ledgers: ledgers.map((l) => ({ name: l.name, group: l.parent, chain: chainOf(l.parent, groups), credit: l.credit })),
    stock: stock && {
      opening: round2(stock.reduce((a, i) => a + i.opening, 0)),
      closing: round2(stock.reduce((a, i) => a + i.closing, 0)),
      items: stock.map((i) => ({
        name: i.name,
        group: i.parent,
        chain: chainOf(i.parent, stockGroups),
        opening: i.opening,
        closing: i.closing,
        quantity: i.quantity,
        unit: i.unit,
      })),
    },
    warnings,
  };
}

const problemText = (e: unknown): string => (e instanceof Error ? e.message : "it didn't answer");

/**
 * One company's ledgers, groups and stock as on a date. Nominal accounts (sales, expenses...) are read from the
 * start of the Indian financial year, so they show "this year so far"; balance sheet accounts show their balance.
 * Only the ledgers are essential: if the groups or the stock can't be read the rest still works, with a warning.
 */
export async function loadBooks(conn: Conn, company: string, asOn: string, opts: { timeoutMs?: number } = {}): Promise<Books> {
  const fyStart = financialYearStart(asOn);
  const warnings: string[] = [];

  const ledgers = await readLedgers(conn, company, fyStart, asOn, warnings, opts.timeoutMs);

  let groups: Map<string, string> | null = null;
  try {
    groups = await readGroups(conn, company, opts.timeoutMs);
  } catch (e) {
    warnings.push(`The group structure couldn't be read (${problemText(e)}), so totals use only each ledger's own group.`);
  }

  let stock: RawStockItem[] | null = null;
  let stockGroups: Map<string, string> | null = null;
  try {
    stock = await readStock(conn, company, fyStart, asOn, opts.timeoutMs);
    // The stock group tree only sharpens the sorting into vehicles and spares, so it is allowed to fail quietly.
    stockGroups = await readStockGroups(conn, company, opts.timeoutMs).catch(() => null);
  } catch (e) {
    warnings.push(`Stock values couldn't be read (${problemText(e)}), so gross profit and net profit leave stock out.`);
  }

  return assembleBooks({ company, asOn, fyStart, ledgers, groups, stock, stockGroups, warnings });
}

/**
 * What Setup shows after "Check connection": a few of the biggest balances (to check debit and credit against
 * TallyPrime) and the real names of the stock groups and the sales and purchase ledgers (so the words that sort
 * them into vehicles, spares and service can be matched to how this business named things).
 */
export async function discover(conn: Conn, company: string, asOn: string, opts: { timeoutMs?: number } = {}) {
  const books = await loadBooks(conn, company, asOn, opts);
  const names = (rows: LedgerRow[]) =>
    [...rows].sort((a, b) => Math.abs(b.credit) - Math.abs(a.credit)).slice(0, 12).map((l) => l.name);
  const groupTotals = new Map<string, number>();
  for (const i of books.stock?.items ?? []) groupTotals.set(i.group || "(no group)", (groupTotals.get(i.group || "(no group)") ?? 0) + i.closing);
  return {
    sample: [...books.ledgers]
      .filter((l) => l.credit !== 0)
      .sort((a, b) => Math.abs(b.credit) - Math.abs(a.credit))
      .slice(0, 4)
      .map((l) => ({ name: l.name, group: l.group, balance: describe(l.credit) })),
    stockGroups: [...groupTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([g]) => g),
    salesLedgers: names(books.ledgers.filter((l) => inGroup(l, "Sales Accounts"))),
    purchaseLedgers: names(books.ledgers.filter((l) => inGroup(l, "Purchase Accounts"))),
    stockRead: books.stock !== null,
  };
}

// ---------- views ----------

export const inGroup = (l: LedgerRow, group: string): boolean => {
  const g = group.toLowerCase();
  return l.chain.some((c) => c.toLowerCase() === g);
};

const sum = (rows: LedgerRow[]): number => round2(rows.reduce((a, l) => a + l.credit, 0));
const clean = (n: number): number => round2(n) + 0; // turns -0 into 0

export type LedgerView = {
  company: string;
  as_on: string;
  filter: { group?: string; search?: string };
  ledger_count: number;
  total: Money;
  group_totals: { group: string; ledgers: number; balance: Money }[];
  ledgers: { name: string; group: string; balance: Money }[];
  truncated: boolean;
  warnings: string[];
};

/** Ledgers with their balances, biggest first, plus the total of each group. `group` also matches any group above a ledger's own. */
export function ledgerView(books: Books, f: { group?: string; search?: string; max?: number; includeZero?: boolean }): LedgerView {
  const search = f.search?.trim().toLowerCase();
  let rows = books.ledgers;
  if (f.group?.trim()) rows = rows.filter((l) => inGroup(l, f.group!.trim()));
  if (search) rows = rows.filter((l) => l.name.toLowerCase().includes(search) || l.group.toLowerCase().includes(search));
  if (!f.includeZero) rows = rows.filter((l) => l.credit !== 0);
  rows = [...rows].sort((a, b) => Math.abs(b.credit) - Math.abs(a.credit) || a.name.localeCompare(b.name));

  const max = Math.min(Math.max(Math.trunc(f.max ?? 40), 1), 150);
  const byGroup = new Map<string, LedgerRow[]>();
  for (const l of rows) byGroup.set(l.group || "(no group)", [...(byGroup.get(l.group || "(no group)") ?? []), l]);
  const group_totals = [...byGroup.entries()]
    .map(([group, list]) => ({ group, ledgers: list.length, net: sum(list) }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
    .slice(0, 30)
    .map((g) => ({ group: g.group, ledgers: g.ledgers, balance: describe(g.net) }));

  return {
    company: books.company,
    as_on: books.asOn,
    filter: { ...(f.group?.trim() ? { group: f.group.trim() } : {}), ...(search ? { search: f.search!.trim() } : {}) },
    ledger_count: rows.length,
    total: describe(sum(rows)),
    group_totals,
    ledgers: rows.slice(0, max).map((l) => ({ name: l.name, group: l.group, balance: describe(l.credit) })),
    truncated: rows.length > max,
    warnings: books.warnings,
  };
}

const SECTIONS = [
  { key: "sales", label: "Sales", group: "Sales Accounts", income: true },
  { key: "direct_income", label: "Direct income", group: "Direct Incomes", income: true },
  { key: "purchases", label: "Purchases", group: "Purchase Accounts", income: false },
  { key: "direct_expenses", label: "Direct expenses", group: "Direct Expenses", income: false },
  { key: "indirect_income", label: "Indirect income", group: "Indirect Incomes", income: true },
  { key: "indirect_expenses", label: "Indirect expenses", group: "Indirect Expenses", income: false },
] as const;

type SectionKey = (typeof SECTIONS)[number]["key"];

export type ProfitAndLoss = {
  company: string;
  period: { from: string; to: string };
  sections: { key: SectionKey; label: string; group: string; total: number; top_ledgers: { name: string; amount: number }[]; more_ledgers: number }[];
  opening_stock: number | null;
  closing_stock: number | null;
  gross_result: { amount: number; label: "profit" | "loss" };
  net_result: { amount: number; label: "profit" | "loss" };
  notes: string[];
  warnings: string[];
};

const label = (n: number): "profit" | "loss" => (n < 0 ? "loss" : "profit");

/**
 * Profit and loss for the financial year so far, worked out the way Tally's own statement is:
 * gross = sales + direct income + closing stock - opening stock - purchases - direct expenses;
 * net = gross + indirect income - indirect expenses. Each section's total is on its normal side, so a plain
 * positive number is the usual case and a negative one means that section ran the other way (for example returns).
 */
export function profitAndLoss(books: Books): ProfitAndLoss {
  const taken = new Set<string>();
  const sections = SECTIONS.map((s) => {
    const rows = books.ledgers.filter((l) => !taken.has(l.name) && inGroup(l, s.group));
    rows.forEach((l) => taken.add(l.name));
    const direction = s.income ? 1 : -1;
    const lines = rows
      .map((l) => ({ name: l.name, amount: clean(l.credit * direction) }))
      .filter((l) => l.amount !== 0)
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    return { key: s.key, label: s.label, group: s.group, total: clean(sum(rows) * direction), top_ledgers: lines.slice(0, 12), more_ledgers: Math.max(0, lines.length - 12) };
  });
  const total = (k: SectionKey) => sections.find((s) => s.key === k)!.total;

  const opening = books.stock?.opening ?? 0;
  const closing = books.stock?.closing ?? 0;
  const gross = clean(total("sales") + total("direct_income") + closing - opening - total("purchases") - total("direct_expenses"));
  const net = clean(gross + total("indirect_income") - total("indirect_expenses"));

  const warnings = [...books.warnings];
  // Sales are normally credits and purchases normally debits. If both came out "backwards", the sign setting is probably wrong.
  if (total("sales") < 0 && total("purchases") <= 0) {
    warnings.push("Sales and purchases both came out on the unusual side, so debit and credit may be swapped. Check the sign setting in Setup, then compare with TallyPrime.");
  }

  return {
    company: books.company,
    period: { from: books.fyStart, to: books.asOn },
    sections,
    opening_stock: books.stock ? books.stock.opening : null,
    closing_stock: books.stock ? books.stock.closing : null,
    gross_result: { amount: Math.abs(gross), label: label(gross) },
    net_result: { amount: Math.abs(net), label: label(net) },
    notes: [
      "Worked out from Tally's ledger balances by this app, for the financial year starting 1 April. Compare with TallyPrime's own Profit & Loss the first time.",
      "Only the standard Tally groups are counted (Sales Accounts, Purchase Accounts, Direct/Indirect Incomes, Direct/Indirect Expenses).",
    ],
    warnings,
  };
}

export type Snapshot = {
  company: string;
  as_on: string;
  /** All amounts are plain rupee numbers on their usual side; negative means the unusual side. */
  cash_and_bank: number;
  receivables: number;
  payables: number;
  sales_this_year: number;
  /** Positive is profit, negative is loss. */
  net_result: number;
  stock_included: boolean;
  warnings: string[];
};

/** The handful of figures a dashboard shows: money in hand, money owed to and by the business, and how the year is going. */
export function snapshot(books: Books): Snapshot {
  const group = (...names: string[]) => books.ledgers.filter((l) => names.some((n) => inGroup(l, n)));
  const pl = profitAndLoss(books);
  const net = pl.net_result.label === "loss" ? -pl.net_result.amount : pl.net_result.amount;
  return {
    company: books.company,
    as_on: books.asOn,
    cash_and_bank: clean(-sum(group("Cash-in-Hand", "Bank Accounts"))),
    receivables: clean(-sum(group("Sundry Debtors"))),
    payables: clean(sum(group("Sundry Creditors"))),
    sales_this_year: pl.sections.find((s) => s.key === "sales")!.total,
    net_result: clean(net),
    stock_included: books.stock !== null,
    warnings: pl.warnings,
  };
}
