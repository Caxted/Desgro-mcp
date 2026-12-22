import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { addDays, todayIST } from "@/lib/dates";
import { openSecret, sealSecret } from "@/lib/secrets";
import { usableSecret } from "@/lib/session";
import { getStore, storeIsDurable } from "@/lib/store";
import { creditPositive } from "./amounts";
import { assembleBooks, nameOf, parentsOf, stockItemsOf, type Books, type RawLedger } from "./books";
import { decodeAnswer } from "./client";
import { TallyError } from "./errors";
import { financialYearStart } from "./requests";
import { cleanTallyXml, findFirst, firstChild, parseXml, textOf, type XNode } from "./xml";

/**
 * The other way round from client.ts: here Tally sends its figures to this site, because the client's Tally runs on
 * a hosting company's computer that this site can't call. An add-on inside Tally (tally-addon/) posts one company
 * per request to /api/tally/push. The newest figures for each company are kept, sealed, and replace the ones before.
 *
 * Nothing goes back to Tally except "received" or "not received", so this can't change a book either.
 * A delivery is kept only if it is whole and makes sense; otherwise the figures from before stay as they were.
 */

/** Vercel refuses request bodies over 4.5 MB, so there is no point in promising more. */
export const MAX_PUSH_BYTES = 4_400_000;
export const MAX_PUSH_COMPANIES = 12;
/** After this long without a delivery, answers carry a warning. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

const LIST_KEY = "tally:push:companies";
const bookKey = (company: string) => `tally:push:books:${createHash("sha256").update(company).digest("hex").slice(0, 32)}`;

export type PushedCompany = { name: string; asOn: string; receivedAt: string };

const bad = (message: string) => new TallyError("bad_input", message);

// ---------- reading a delivery ----------

/** Every node with one of these names, wherever Tally nested it. Doesn't look inside a match. */
function collect(root: XNode, names: string[]): Record<string, XNode[]> {
  const out: Record<string, XNode[]> = Object.fromEntries(names.map((n) => [n, []]));
  const walk = (n: XNode) => {
    for (const c of n.children) {
      if (Object.hasOwn(out, c.name)) out[c.name].push(c);
      else walk(c);
    }
  };
  walk(root);
  return out;
}

/** "2026-4-1" -> "2026-04-01". The add-on builds dates from numbers, so the regional settings of Tally's computer don't matter. */
function pushedDate(raw: string): string | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw.replace(/[\s,]/g, ""));
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Turns one delivery into a company's books, or says why it can't be used. */
export function readPush(bytes: Uint8Array, today: string = todayIST()): Books {
  const text = cleanTallyXml(decodeAnswer(bytes));
  // The XML reader forgives a cut-off answer. Here that would quietly replace good figures with half of them.
  if (!/<\/ENVELOPE>\s*$/i.test(text)) throw bad("The data arrived incomplete.");
  const envelope = findFirst(parseXml(text), "ENVELOPE");
  if (!envelope || textOf(findFirst(envelope, "DGFORMAT")) !== "1") throw bad("That isn't data from the DesGro add-on.");
  if (textOf(findFirst(envelope, "DGEND")) !== "1") throw bad("The data arrived incomplete.");

  const company = textOf(findFirst(envelope, "DGCOMPANY"));
  if (!company || company.length > 200) throw bad("The company name is missing.");

  const asOn = pushedDate(textOf(findFirst(envelope, "DGTODATE")));
  const from = pushedDate(textOf(findFirst(envelope, "DGFROMDATE")));
  if (!asOn || !from) throw bad("The dates are missing.");
  if (asOn < addDays(today, -2) || asOn > addDays(today, 2)) {
    throw bad(`The figures are as on ${asOn}, which isn't today. Check the date on Tally's computer.`);
  }
  const fyStart = financialYearStart(asOn);
  if (from !== fyStart) throw bad(`The figures start on ${from}, but this financial year starts on ${fyStart}.`);

  const found = collect(envelope, ["LEDGER", "GROUP", "STOCKITEM", "STOCKGROUP"]);
  const warnings: string[] = [];
  let unreadable = 0;
  const ledgers: RawLedger[] = found.LEDGER.map((o) => {
    // The add-on says Dr or Cr outright, so there is no sign to guess.
    const side = textOf(firstChild(o, "SIDE")).toLowerCase();
    const amount = creditPositive(textOf(firstChild(o, "CLOSINGBALANCE")), true);
    const known = amount !== null && (side === "dr" || side === "cr" || amount === 0);
    if (!known) unreadable++;
    const credit = known && amount !== 0 ? (side === "dr" ? -Math.abs(amount) : Math.abs(amount)) : 0;
    return { name: nameOf(o), parent: textOf(firstChild(o, "PARENT")), credit };
  }).filter((l) => l.name);
  if (ledgers.length === 0) throw bad("There are no ledgers in the data.");
  if (found.GROUP.length === 0) throw bad("There are no groups in the data.");
  if (unreadable > 0) warnings.push(`${unreadable} balance${unreadable === 1 ? "" : "s"} couldn't be read and ${unreadable === 1 ? "was" : "were"} counted as zero.`);

  return assembleBooks({
    company,
    asOn,
    fyStart,
    ledgers,
    groups: parentsOf(found.GROUP),
    stock: stockItemsOf(found.STOCKITEM),
    stockGroups: parentsOf(found.STOCKGROUP),
    warnings,
  });
}

// ---------- keeping it ----------

const seal = (value: unknown, secret: string) => sealSecret(gzipSync(JSON.stringify(value)).toString("base64"), secret);

function unseal<T>(sealed: string | null, secret: string): T | null {
  const packed = sealed ? openSecret(sealed, secret) : null;
  if (!packed) return null; // nothing there, or SESSION_SECRET changed: the next delivery fills it again
  try {
    return JSON.parse(gunzipSync(Buffer.from(packed, "base64")).toString("utf8")) as T;
  } catch {
    return null;
  }
}

const secretNow = () => usableSecret(process.env.SESSION_SECRET);

/** The companies Tally has sent, by name, with when each last arrived. */
export async function pushedCompanies(): Promise<PushedCompany[]> {
  const secret = secretNow();
  if (!secret) return [];
  return unseal<PushedCompany[]>(await getStore().get(LIST_KEY), secret) ?? [];
}

export async function savePush(books: Books, now: Date = new Date()): Promise<PushedCompany> {
  const secret = secretNow();
  if (!secret || !storeIsDurable()) throw new Error("There is nowhere safe to keep the accounts on this server yet.");
  const others = (await pushedCompanies()).filter((c) => c.name !== books.company);
  if (others.length >= MAX_PUSH_COMPANIES) throw bad(`This site keeps at most ${MAX_PUSH_COMPANIES} companies.`);
  const entry: PushedCompany = { name: books.company, asOn: books.asOn, receivedAt: now.toISOString() };
  // Books first: the list must never name a company whose figures aren't there.
  await getStore().set(bookKey(books.company), seal(books, secret));
  await getStore().set(LIST_KEY, seal([...others, entry].sort((a, b) => a.name.localeCompare(b.name)), secret));
  return entry;
}

export async function loadPushed(company: string): Promise<Books | null> {
  const secret = secretNow();
  return secret ? unseal<Books>(await getStore().get(bookKey(company)), secret) : null;
}

/** Forgets every company's figures. */
export async function clearPushed(): Promise<void> {
  const companies = await pushedCompanies();
  for (const c of companies) await getStore().del(bookKey(c.name));
  await getStore().del(LIST_KEY);
}

/** A sentence for answers when deliveries have stopped, or null while they are recent. */
export function staleWarning(receivedAt: string, now: number = Date.now()): string | null {
  const age = now - Date.parse(receivedAt);
  if (!(age > STALE_AFTER_MS)) return null;
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(receivedAt));
  return `Tally last sent these figures on ${when} (India time), so they may be out of date. Check that Tally is open on its computer.`;
}
