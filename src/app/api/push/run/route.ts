import { NextRequest } from "next/server";
import { runPush, runToken } from "@/lib/push";
import { safeEqual } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Called every 5 minutes by QStash with its own key. It answers with a number only, never with what was sent. */
export async function POST(req: NextRequest) {
  const token = runToken();
  if (!token || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${token}`)) return Response.json({ error: "Not allowed" }, { status: 401 });
  try {
    return Response.json({ sent: await runPush() });
  } catch (e) {
    console.error("[push] Run failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
