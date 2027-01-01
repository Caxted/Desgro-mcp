import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { SarvamError } from "@/lib/sarvam/http";
import { isLanguage } from "@/lib/sarvam/languages";
import { speak } from "@/lib/sarvam/speech";
import { isVoice } from "@/lib/sarvam/voices";
import { getServiceKey } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Turns a piece of text into speech. */
export async function POST(req: NextRequest) {
  // Only the signed-in owner: each call is charged to their Sarvam account.
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  }

  const apiKey = await getServiceKey("sarvam").catch(() => null);
  if (!apiKey) return json({ error: "not_configured", message: "Read aloud needs a Sarvam key. Add it in Setup." }, 503);

  const body = (await req.json().catch(() => null)) as { text?: unknown; language?: unknown; voice?: unknown; latin?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return json({ error: "bad_request", message: "There's nothing to read." }, 400);

  try {
    const hint = isLanguage(body?.language) ? body.language : undefined;
    const latin = isLanguage(body?.latin) ? body.latin : undefined;
    return json({ ok: true, audio: await speak(text, apiKey, fetch, hint, isVoice(body?.voice) ? body.voice : "male", latin) }, 200);
  } catch (e) {
    const message = e instanceof SarvamError ? e.message : "Couldn't read that aloud just now. Try again.";
    console.error("[speak]", message);
    return json({ error: "failed", message }, 502);
  }
}
