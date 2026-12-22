import { NextRequest } from "next/server";
import { appUrl, sessionFromRequest } from "@/lib/auth";
import { canSaveConnection, newPushKey, removePush, savePushKey } from "@/lib/settings";
import { addonSettings } from "@/lib/tally/addon";
import { forgetTallyCache } from "@/lib/tally/service";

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

/** Makes the key the Tally add-on sends with, and returns it once, inside the add-on's settings file. */
export async function POST(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;
  if (!canSaveConnection()) {
    return json({ error: "no_storage", message: "This site can't remember settings yet, so it can't keep a key. See the note at the top of Setup." }, 503);
  }
  try {
    const key = newPushKey();
    await savePushKey(key);
    return json({ ok: true, settings: addonSettings(appUrl("/api/tally/push").toString(), key) }, 200);
  } catch (e) {
    console.error("[setup] Couldn't make the Tally key:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "save_failed", message: "The key couldn't be made just now. Please try again in a minute." }, 500);
  }
}

/** Switches sending off and deletes the figures Tally sent. */
export async function DELETE(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;
  try {
    await removePush();
    forgetTallyCache();
    return json({ ok: true }, 200);
  } catch (e) {
    console.error("[setup] Couldn't switch Tally sending off:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "remove_failed", message: "That didn't work just now. Please try again in a minute." }, 500);
  }
}
