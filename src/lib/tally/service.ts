import { todayIST } from "@/lib/dates";
import { getPushWords, getTallyConnection } from "@/lib/settings";
import { loadBooks, snapshot, type Books, type Snapshot } from "./books";
import { cleanWords, type CategoryWords } from "./categories";
import { TallyError } from "./errors";
import { loadPushed, pushedCompanies, staleWarning, type PushedCompany } from "./push";
import type { TallyConnection } from "./types";

/**
 * What the rest of the app calls. It loads the saved connection, works out which company a person meant, and
 * keeps each company's books for a minute, so a dashboard refresh (or the assistant asking three questions in a
 * row) doesn't make Tally, which is a desktop program, do the same work again.
 *
 * Figures come from one of two places: this app asks Tally (a connection saved in Setup), or, where Tally's computer
 * can't be reached, Tally sends them here (push.ts). A connection wins if there are both. Callers never need to know.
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

type Source = { companies: string[]; categories?: CategoryWords } & (
  | { kind: "ask"; conn: TallyConnection }
  | { kind: "sent"; deliveries: PushedCompany[] }
);

async function findSource(): Promise<Source | null> {
  const conn = await getTallyConnection();
  if (conn) return { kind: "ask", conn, companies: conn.companies, categories: conn.categories };
  const deliveries = await pushedCompanies();
  if (deliveries.length === 0) return null;
  return { kind: "sent", deliveries, companies: deliveries.map((d) => d.name), categories: await getPushWords() };
}

/** Where the figures come from, or an error that says to connect Tally. */
export async function requireTally(): Promise<Source> {
  const source = await findSource();
  if (!source) throw new TallyError("not_connected", NOT_CONNECTED_MESSAGE);
  return source;
}

/** Is there a Tally connection with at least one company chosen? Never throws. */
export async function tallyConfigured(): Promise<boolean> {
  const source = await findSource().catch(() => null);
  return Boolean(source && source.companies.length > 0);
}

/** "motors" finds "Acme Motors". With one company, no name is needed. */
export function resolveCompany(conn: { companies: string[] }, hint?: string): string {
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

/** The figures Tally sent. They are for one day only, so a question about another day gets a plain no, never the wrong day's numbers. */
async function sentBooks(delivery: PushedCompany, asOn?: string): Promise<Books> {
  if (asOn && asOn !== delivery.asOn) {
    throw new TallyError("bad_input", `Tally sends this site its latest figures only. The ones here are as on ${delivery.asOn}, so ${asOn} can't be looked up.`);
  }
  const books = await cached(`sent|${delivery.name}|${delivery.receivedAt}`, async () => {
    const found = await loadPushed(delivery.name);
    if (!found) throw new TallyError("tally_error", `The figures for ${delivery.name} couldn't be read. They will be replaced the next time Tally sends.`);
    return found;
  });
  const stale = staleWarning(delivery.receivedAt);
  return stale ? { ...books, warnings: [stale, ...books.warnings] } : books;
}

/** One company's books from wherever they come. With no date: today's when asking Tally, the latest when Tally sends. */
function booksFor(source: Source, company: string, asOn?: string, timeoutMs?: number): Promise<Books> {
  if (source.kind === "sent") return sentBooks(source.deliveries.find((d) => d.name === company)!, asOn);
  const { conn } = source;
  const day = asOn ?? todayIST();
  const id = [conn.url, conn.keyHeader, conn.debitIsNegative, company, day].join("|");
  return cached(id, () => loadBooks(conn, company, day, { timeoutMs }));
}

function cached(id: string, load: () => Promise<Books>): Promise<Books> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.books;

  if (cache.size >= MAX_CACHED) cache.clear();
  const books = load();
  cache.set(id, { at: Date.now(), books });
  books.catch(() => {
    if (cache.get(id)?.books === books) cache.delete(id); // a failure is never kept
  });
  return books;
}

/** One company's books, for the tools. */
export async function getBooks(companyHint: string | undefined, asOn?: string): Promise<Books> {
  const conn = await requireTally();
  return booksFor(conn, resolveCompany(conn, companyHint), asOn ? parseAsOn(asOn) : undefined);
}

/** The words that sort stock, sales and purchases into vehicles, spare parts and service. */
export async function categoryWords(): Promise<CategoryWords> {
  return cleanWords((await requireTally()).categories);
}

/** The companies chosen in Setup (empty when Tally isn't connected). Never throws. */
export async function chosenCompanies(): Promise<string[]> {
  const source = await findSource().catch(() => null);
  return source?.companies ?? [];
}

/** One chosen company's books as on today, with the words that sort its stock, sales and purchases. Shares the one-minute cache. */
export async function companyBooks(company: string, opts: { timeoutMs?: number } = {}): Promise<{ books: Books; words: CategoryWords }> {
  const conn = await requireTally();
  if (!conn.companies.includes(company)) {
    throw new TallyError("bad_input", `"${company}" isn't one of the companies chosen in Setup.`);
  }
  return { books: await booksFor(conn, company, undefined, opts.timeoutMs), words: cleanWords(conn.categories) };
}

export type CompanySnapshot = { company: string; ok: true; snapshot: Snapshot } | { company: string; ok: false; error: unknown };

/**
 * The dashboard's figures for every chosen company. One company being unreachable doesn't hide the other, and
 * nothing here throws: a problem comes back as { ok: false, error } like every other dashboard loader.
 */
export async function accountSnapshots(opts: { timeoutMs?: number } = {}): Promise<CompanySnapshot[]> {
  let conn: Source | null;
  try {
    conn = await findSource();
  } catch (error) {
    return [{ company: "Tally", ok: false, error }];
  }
  if (!conn || conn.companies.length === 0) return [];
  const live = conn;
  return Promise.all(
    live.companies.map(async (company): Promise<CompanySnapshot> => {
      try {
        return { company, ok: true, snapshot: snapshot(await booksFor(live, company, undefined, opts.timeoutMs)) };
      } catch (error) {
        return { company, ok: false, error };
      }
    })
  );
}
