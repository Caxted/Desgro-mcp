import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { gatherReminders } from "@/lib/reminders-source";

export const dynamic = "force-dynamic";

/**
 * What the browser's meeting alerts ask about once a minute: only meetings that are about to start
 * (one cheap Calendar call). For the signed-in owner only; the proxy checks too, but this is the real gate.
 */
export async function GET(req: NextRequest) {
  if (!sessionFromRequest(req)) return Response.json({ error: "Not signed in" }, { status: 401 });

  const { reminders, unavailable } = await gatherReminders({ meetingsOnly: true });
  return Response.json(
    { reminders: reminders.filter((r) => r.notify), ok: unavailable.length === 0 },
    { headers: { "Cache-Control": "no-store" } }
  );
}
