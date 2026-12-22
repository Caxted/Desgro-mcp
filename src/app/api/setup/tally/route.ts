import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { todayIST } from "@/lib/dates";
import { canSaveConnection, getTallyConnection, removeTallyConnection, saveTallyConnection } from "@/lib/settings";
import { listCompanies, sampleLedgers } from "@/lib/tally/books";
import { checkTallyUrl, cleanKeyHeader, cleanTallyKey } from "@/lib/tally/client";
import { TallyError } from "@/lib/tally/errors";
import { forgetTallyCache } from "@/lib/tally/service";
import type { TallyConnection } from "@/lib/tally/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
      let sample: { company: string; rows: { name: string; group: string; amount: number; side: string | null }[] } | null = null;
      try {
        const rows = await sampleLedgers(conn, company, todayIST(), { timeoutMs: 15_000 });
        sample = { company, rows: rows.map((r) => ({ name: r.name, group: r.group, amount: r.balance.amount, side: r.balance.side })) };
      } catch {
        /* the connection works; the sample is a bonus */
      }
      return json({ ok: true, companies: found, sample }, 200);
    }

    const chosen = Array.isArray(body.companies) ? body.companies.filter((c): c is string => typeof c === "string") : [];
    const unknown = chosen.filter((c) => !found.includes(c));
    if (chosen.length === 0 || chosen.length > 12 || unknown.length > 0) {
      return json({ error: "bad_input", message: "Choose at least one of the companies Tally listed." }, 400);
    }

    await saveTallyConnection({ ...conn, companies: chosen });
    forgetTallyCache();
    return json({ ok: true }, 200);
  } catch (e) {
    return failure(e);
  }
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
