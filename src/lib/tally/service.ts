import { todayIST } from "@/lib/dates";
import { getTallyConnection } from "@/lib/settings";
import { loadBooks, snapshot, type Books, type Snapshot } from "./books";
import { cleanWords, type CategoryWords } from "./categories";
import { TallyError } from "./errors";
import type { TallyConnection } from "./types";

/**
 * What the rest of the app calls. It loads the saved connection, works out which company a person meant, and
 * keeps each company's books for a minute, so a dashboard refresh (or the assistant asking three questions in a
 * row) doesn't make Tally, which is a desktop program, do the same work again.
 */

const TTL_MS = 60_000;
const MAX_CACHED = 40;

type Entry = { at: number; books: Promise<Books> };
type Registry = { __dgTally?: Map<string, Entry> };
const cache = ((globalThis as Registry).__dgTally ??= new Map());

export function forgetTallyCache(): void {
  cache.clear();
}

export const NOT_CONNECTED_MESSAGE = "Tally isn't connected yet. Open Setup and use \"Connect Tally\" first.";

/** The saved connection, or an error that says to connect Tally. */
export async function requireTally(): Promise<TallyConnection> {
  const conn = await getTallyConnection();
  if (!conn) throw new TallyError("not_connected", NOT_CONNECTED_MESSAGE);
  return conn;
}

/** Is there a Tally connection with at least one company chosen? Never throws. */
export async function tallyConfigured(): Promise<boolean> {
  const conn = await getTallyConnection().catch(() => null);
  return Boolean(conn && conn.companies.length > 0);
}

/** "motors" finds "Acme Motors". With one company, no name is needed. */
export function resolveCompany(conn: TallyConnection, hint?: string): string {
  const names = conn.companies;
  if (names.length === 0) {
    throw new TallyError("not_connected", "Tally is connected, but no company is chosen yet. Open Setup and choose the companies to read.");
  }
  const wanted = hint?.trim().toLowerCase();
  if (!wanted) {
    if (names.length === 1) return names[0];
    throw new TallyError("bad_input", `Which company? The choices are: ${names.join(", ")}.`);
  }
  const exact = names.find((n) => n.toLowerCase() === wanted);
  if (exact) return exact;
  const partial = names.filter((n) => n.toLowerCase().includes(wanted));
  if (partial.length === 1) return partial[0];
  throw new TallyError(
    "bad_input",
    `${partial.length > 1 ? "That matches more than one company" : "There's no company by that name"}. The choices are: ${names.join(", ")}.`
  );
}

/** A date as YYYY-MM-DD, defaulting to today in India. */
export function parseAsOn(value?: string): string {
  if (!value) return todayIST();
  const real = /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!real) throw new TallyError("bad_input", "That date should look like 2026-03-31.");
  return value;
}

function booksFor(conn: TallyConnection, company: string, asOn: string, timeoutMs?: number): Promise<Books> {
  const id = [conn.url, conn.keyHeader, conn.debitIsNegative, company, asOn].join("|");
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.books;

  if (cache.size >= MAX_CACHED) cache.clear();
  const books = loadBooks(conn, company, asOn, { timeoutMs });
  cache.set(id, { at: Date.now(), books });
  books.catch(() => {
    if (cache.get(id)?.books === books) cache.delete(id); // a failure is never kept
  });
  return books;
}

/** One company's books, for the tools. */
export async function getBooks(companyHint: string | undefined, asOn?: string): Promise<Books> {
  const conn = await requireTally();
  return booksFor(conn, resolveCompany(conn, companyHint), parseAsOn(asOn));
}

/** The words that sort stock, sales and purchases into vehicles, spare parts and service. */
export async function categoryWords(): Promise<CategoryWords> {
  return cleanWords((await requireTally()).categories);
}

/** The companies chosen in Setup (empty when Tally isn't connected). Never throws. */
export async function chosenCompanies(): Promise<string[]> {
  const conn = await getTallyConnection().catch(() => null);
  return conn?.companies ?? [];
}

/** One chosen company's books as on today, with the words that sort its stock, sales and purchases. Shares the one-minute cache. */
export async function companyBooks(company: string, opts: { timeoutMs?: number } = {}): Promise<{ books: Books; words: CategoryWords }> {
  const conn = await requireTally();
  if (!conn.companies.includes(company)) {
    throw new TallyError("bad_input", `"${company}" isn't one of the companies chosen in Setup.`);
  }
  return { books: await booksFor(conn, company, todayIST(), opts.timeoutMs), words: cleanWords(conn.categories) };
}

export type CompanySnapshot = { company: string; ok: true; snapshot: Snapshot } | { company: string; ok: false; error: unknown };

/**
 * The dashboard's figures for every chosen company. One company being unreachable doesn't hide the other, and
 * nothing here throws: a problem comes back as { ok: false, error } like every other dashboard loader.
 */
export async function accountSnapshots(opts: { timeoutMs?: number } = {}): Promise<CompanySnapshot[]> {
  let conn: TallyConnection | null;
  try {
    conn = await getTallyConnection();
  } catch (error) {
    return [{ company: "Tally", ok: false, error }];
  }
  if (!conn || conn.companies.length === 0) return [];
  const live = conn;
  const asOn = todayIST();
  return Promise.all(
    live.companies.map(async (company): Promise<CompanySnapshot> => {
      try {
        return { company, ok: true, snapshot: snapshot(await booksFor(live, company, asOn, opts.timeoutMs)) };
      } catch (error) {
        return { company, ok: false, error };
      }
    })
  );
}
