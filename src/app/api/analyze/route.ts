import { NextRequest } from "next/server";
import { PROVIDER_INFO } from "@/lib/ai/providers";
import { AnalysisRefused } from "@/lib/analysis/briefing";
import { AnalyzeRefusal, analyzeOnce } from "@/lib/analysis/saved";
import { sessionFromRequest, sessionSecret } from "@/lib/auth";
import { openAssistant, type Assistant } from "@/lib/chat/config";
import { errorForLog, plainAssistantError } from "@/lib/chat/errors";
import { getProvider } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Reading Tally and Google, then one request to the AI. 60 seconds is allowed on every Vercel plan.
export const maxDuration = 60;

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The Analyze button. Reads what is connected once, asks the chosen AI for one short briefing, saves it and returns it.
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
  let assistant: Assistant | null = null;
  try {
    assistant = await openAssistant();
  } catch (e) {
    console.error("[analyze] Couldn't read the assistant key:", errorForLog(e));
    return json({ error: "storage", message: "Couldn't load the settings just now. Try again in a minute." }, 503);
  }
  const { company, product } = PROVIDER_INFO[assistant?.provider ?? (await getProvider())];
  if (!secret || !assistant) {
    return json({ error: "not_configured", message: `Analyze needs your ${company} key. Open Setup and add it in step 4.` }, 503);
  }

  try {
    const { briefing, cached } = await analyzeOnce({ client: assistant.client, model: assistant.model, secret });
    return json({ ok: true, briefing, cached }, 200);
  } catch (e) {
    if (e instanceof AnalyzeRefusal) return json({ error: e.code, message: e.message }, e.code === "daily_limit" ? 429 : 422);
    console.error("[analyze]", errorForLog(e));
    if (e instanceof AnalysisRefused) return json({ error: "refused", message: `${product} didn't write this one. Press Analyze to try again.` }, 502);
    return json({ error: "failed", message: plainAssistantError(e) }, 502);
  }
}
