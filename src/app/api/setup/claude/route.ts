import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { disconnectClaude } from "@/lib/claude/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Ends the Claude connection at once. Needs the signed-in cookie and a JSON body, so another website can't trigger it. */
export async function DELETE(req: NextRequest) {
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  }
  try {
    await disconnectClaude();
    return json({ ok: true }, 200);
  } catch (e) {
    console.error("[setup] Couldn't disconnect Claude:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "remove_failed", message: "Claude couldn't be disconnected just now. Please try again in a minute." }, 500);
  }
}
