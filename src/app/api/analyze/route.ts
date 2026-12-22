import { NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { AnalysisRefused } from "@/lib/analysis/briefing";
import { AnalyzeRefusal, analyzeOnce } from "@/lib/analysis/saved";
import { sessionFromRequest, sessionSecret } from "@/lib/auth";
import { chatApiKey, chatModel } from "@/lib/chat/config";
import { errorForLog, plainAssistantError } from "@/lib/chat/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Reading Tally and Google, then one request to Claude. 60 seconds is allowed on every Vercel plan.
export const maxDuration = 60;

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The Analyze button. Reads what is connected once, asks Claude for one short briefing, saves it and returns it.
 * Nothing here runs unless the signed-in owner presses the button.
 */
export async function POST(req: NextRequest) {
  // The briefing contains the owner's email and accounts, so only the signed-in owner may ask for one.
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  // Another website can't send a JSON body with the owner's cookie, so this also closes that door.
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  }

  const secret = sessionSecret();
  let apiKey: string | null = null;
  try {
    apiKey = await chatApiKey();
  } catch (e) {
    console.error("[analyze] Couldn't read the assistant key:", errorForLog(e));
    return json({ error: "storage", message: "Couldn't load the settings just now. Try again in a minute." }, 503);
  }
  if (!secret || !apiKey) {
    return json({ error: "not_configured", message: "Analyze needs your Anthropic key. Open Setup and add it in step 4." }, 503);
  }

  try {
    const { briefing, cached } = await analyzeOnce({ client: new Anthropic({ apiKey }), model: chatModel(), secret });
    return json({ ok: true, briefing, cached }, 200);
  } catch (e) {
    if (e instanceof AnalyzeRefusal) return json({ error: e.code, message: e.message }, e.code === "daily_limit" ? 429 : 422);
    console.error("[analyze]", errorForLog(e));
    if (e instanceof AnalysisRefused) return json({ error: "refused", message: "Claude didn't write this one. Press Analyze to try again." }, 502);
    return json({ error: "failed", message: plainAssistantError(e) }, 502);
  }
}
