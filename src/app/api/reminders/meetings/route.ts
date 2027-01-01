import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { gatherReminders } from "@/lib/reminders-source";

export const dynamic = "force-dynamic";

/**
 * What the browser's alerts ask about once a minute: meetings about to start and reminders whose time has come
 * (one cheap Calendar call). With `due=1`, asked every few minutes, also the tasks and follow-ups that are due.
 * For the signed-in owner only; the proxy checks too, but this is the real gate.
 */
export async function GET(req: NextRequest) {
  if (!sessionFromRequest(req)) return Response.json({ error: "Not signed in" }, { status: 401 });

  const withDue = req.nextUrl.searchParams.get("due") === "1";
  const { reminders, unavailable } = await gatherReminders(withDue ? { includeEmails: false, limit: 50 } : { meetingsOnly: true, limit: 50 });
  return Response.json(
    {
      reminders: reminders.filter((r) => r.notify),
      ...(withDue ? { due: reminders.filter((r) => r.kind.startsWith("task_") || r.kind.startsWith("followup_")) } : {}),
      ok: unavailable.length === 0,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
