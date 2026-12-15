import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { canSaveConnection, newMcpKey, removeMcpKey, saveMcpKey } from "@/lib/settings";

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

/**
 * Makes a new connection key for other AI apps (Claude Code and the like) and returns it. This is the only time
 * the key exists in readable form: the site keeps just a fingerprint. Making a new one replaces the old one at once.
 */
export async function POST(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;

  if (!canSaveConnection()) {
    return json(
      {
        error: "no_storage",
        message:
          "This site can't remember settings yet, so it can't keep a connection key. Whoever set the site up needs to switch on storage first (see the note at the top of Setup).",
      },
      503
    );
  }

  const key = newMcpKey();
  try {
    const { createdAt } = await saveMcpKey(key);
    return json({ ok: true, key, createdAt }, 200);
  } catch (e) {
    console.error("[setup] Couldn't save the connection key:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "save_failed", message: "The key couldn't be made just now. Please try again in a minute." }, 500);
  }
}

/** Turns the key made in Setup off. */
export async function DELETE(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;
  try {
    await removeMcpKey();
  } catch (e) {
    console.error("[setup] Couldn't remove the connection key:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "remove_failed", message: "The key couldn't be removed just now. Please try again in a minute." }, 500);
  }
  return json({ ok: true }, 200);
}
