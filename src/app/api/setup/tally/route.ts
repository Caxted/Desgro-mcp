import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { todayIST } from "@/lib/dates";
import { canSaveConnection, getTallyConnection, pushKeyInfo, removeTallyConnection, savePushWords, saveTallyConnection, tallyInfo } from "@/lib/settings";
import { discover, listCompanies } from "@/lib/tally/books";
import { cleanWords } from "@/lib/tally/categories";
import { checkTallyUrl, cleanKeyHeader, cleanTallyKey } from "@/lib/tally/client";
import { TallyError } from "@/lib/tally/errors";
import { forgetTallyCache } from "@/lib/tally/service";
import type { TallyConnection } from "@/lib/tally/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// "Check connection" reads one whole company (ledgers, stock, stock groups), which a big Tally can take a while to send.
export const maxDuration = 60;

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Both methods need the signed-in cookie and a JSON body, so another website can't trigger them. */
function refuse(req: NextRequest): Response | null {
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  }
  return null;
}

/** Problems the owner can fix by retyping something are 400s; the rest are Tally or the network not answering. */
function failure(e: unknown): Response {
  if (e instanceof TallyError) {
    return json({ error: e.code, message: e.message }, e.code === "bad_address" || e.code === "bad_input" ? 400 : 502);
  }
  console.error("[setup] Tally check failed:", e instanceof Error ? e.message : "unknown error");
  return json({ error: "failed", message: "That didn't work. Please try again in a minute." }, 500);
}

type Body = {
  action?: unknown;
  url?: unknown;
  key?: unknown;
  keepKey?: unknown;
  keyHeader?: unknown;
  debitIsNegative?: unknown;
  companies?: unknown;
  categories?: unknown;
};

/** What the form sent, checked. The key is only kept from before when the form says to and none was typed. */
async function connectionFrom(body: Body): Promise<Omit<TallyConnection, "companies">> {
  const url = checkTallyUrl(typeof body.url === "string" ? body.url : "").toString();
  const typed = typeof body.key === "string" ? body.key.trim() : "";
  let key = cleanTallyKey(typed);
  if (typed && key === null) {
    throw new TallyError("bad_input", "That key has characters that can't be sent. Copy it again from where you got it.");
  }
  if (!typed && body.keepKey === true) key = (await getTallyConnection())?.key ?? null;
  return { url, key, keyHeader: cleanKeyHeader(body.keyHeader), debitIsNegative: body.debitIsNegative !== false };
}

/**
 * "check" asks Tally which companies it has and shows a few real balances (nothing is saved), so the owner can see the
 * connection works and that debit and credit are the right way round. "save" checks again, then keeps the connection
 * sealed. The key is never sent back to the browser.
 */
export async function POST(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;

  let body: Body = {};
  try {
    body = (await req.json()) as Body;
  } catch {
    /* an empty body is reported as a missing address below */
  }
  const saving = body.action === "save";

  if (saving && !canSaveConnection()) {
    return json(
      {
        error: "no_storage",
        message:
          "This site can't remember settings yet, so it can't keep the connection. Whoever set the site up needs to switch on storage first (see the note at the top of Setup).",
      },
      503
    );
  }

  try {
    if (body.action === "words") return await saveWords(body);

    const conn = await connectionFrom(body);
    const found = await listCompanies(conn);
    if (found.length === 0) {
      return json(
        { error: "no_company", message: "Tally answered, but it has no company open. Open your companies in TallyPrime, then try again." },
        422
      );
    }

    if (!saving) {
      // A few real balances from the first company: the quickest way to see that the numbers and Dr/Cr are right.
      const company = found[0];
      // The real names of its stock groups and sales and purchase ledgers go with it, so the words that sort them into
      // vehicles, spare parts and service can be matched to how this business names things.
      let sample: { company: string; rows: { name: string; group: string; amount: number; side: string | null }[] } | null = null;
      let names: { stockGroups: string[]; salesLedgers: string[]; purchaseLedgers: string[]; stockRead: boolean } | null = null;
      try {
        const d = await discover(conn, company, todayIST(), { timeoutMs: 25_000 });
        sample = { company, rows: d.sample.map((r) => ({ name: r.name, group: r.group, amount: r.balance.amount, side: r.balance.side })) };
        names = { stockGroups: d.stockGroups, salesLedgers: d.salesLedgers, purchaseLedgers: d.purchaseLedgers, stockRead: d.stockRead };
      } catch {
        /* the connection works; the sample is a bonus */
      }
      return json({ ok: true, companies: found, sample, names }, 200);
    }

    const chosen = Array.isArray(body.companies) ? body.companies.filter((c): c is string => typeof c === "string") : [];
    const unknown = chosen.filter((c) => !found.includes(c));
    if (chosen.length === 0 || chosen.length > 12 || unknown.length > 0) {
      return json({ error: "bad_input", message: "Choose at least one of the companies Tally listed." }, 400);
    }

    // Only kept when the form sent something; cleanWords drops anything odd and falls back to the defaults per kind.
    const categories = body.categories && typeof body.categories === "object" ? cleanWords(body.categories) : undefined;
    await saveTallyConnection({ ...conn, companies: chosen, ...(categories ? { categories } : {}) });
    forgetTallyCache();
    return json({ ok: true }, 200);
  } catch (e) {
    return failure(e);
  }
}

/** Changes only the words that sort stock, sales and purchases, on the connection already saved here. Tally isn't asked anything. */
async function saveWords(body: Body): Promise<Response> {
  if (!canSaveConnection()) {
    return json({ error: "no_storage", message: "This site can't remember settings yet, so it can't keep a change." }, 503);
  }
  const current = await getTallyConnection();
  if (!current && (await pushKeyInfo())) {
    await savePushWords(body.categories);
    return json({ ok: true }, 200);
  }
  if ((await tallyInfo())?.source !== "saved" || !current) {
    return json({ error: "bad_request", message: "Connect Tally here first. A connection set by whoever runs this site can't be changed from this page." }, 400);
  }
  await saveTallyConnection({ ...current, categories: cleanWords(body.categories) });
  forgetTallyCache();
  return json({ ok: true }, 200);
}

/** Forgets the connection saved in Setup. */
export async function DELETE(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;
  try {
    await removeTallyConnection();
    forgetTallyCache();
  } catch (e) {
    console.error("[setup] Couldn't remove the Tally connection:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "remove_failed", message: "The connection couldn't be removed just now. Please try again in a minute." }, 500);
  }
  return json({ ok: true }, 200);
}
