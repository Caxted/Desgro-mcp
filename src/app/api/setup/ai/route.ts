import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { isProvider } from "@/lib/ai/providers";
import { saveProvider } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Chooses which AI service the assistant uses. */
export async function POST(req: NextRequest) {
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  const body = (req.headers.get("content-type") ?? "").includes("application/json")
    ? ((await req.json().catch(() => null)) as { provider?: unknown } | null)
    : null;
  if (!isProvider(body?.provider)) return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  try {
    await saveProvider(body.provider);
  } catch (e) {
    console.error("[setup] Couldn't save the AI choice:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "save_failed", message: "That couldn't be saved. Please try again in a minute." }, 500);
  }
  return json({ ok: true }, 200);
}
