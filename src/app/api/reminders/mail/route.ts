import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { newMailSince } from "@/lib/gmail";

export const dynamic = "force-dynamic";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** What an open page asks about once a minute: who has written since it last asked. For the signed-in owner only. */
export async function GET(req: NextRequest) {
  if (!sessionFromRequest(req)) return Response.json({ error: "Not signed in" }, { status: 401 });

  const now = Date.now();
  const since = Number(req.nextUrl.searchParams.get("since"));
  const headers = { "Cache-Control": "no-store" };
  // The very first time there is nothing to compare with: only the clock is given, so old mail isn't announced as new.
  if (!Number.isFinite(since) || since <= 0) return Response.json({ ok: true, now, mail: [] }, { headers });
  try {
    return Response.json({ ok: true, now, mail: await newMailSince(Math.max(since, now - WEEK_MS)) }, { headers });
  } catch {
    return Response.json({ ok: false, now, mail: [] }, { headers }); // Gmail not connected, or not answering: ask again later
  }
}
