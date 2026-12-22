import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { SarvamError } from "@/lib/sarvam/http";
import { isLanguage } from "@/lib/sarvam/languages";
import { MAX_TRANSLATE_CHARS, MAX_TRANSLATE_ITEMS, translateMany } from "@/lib/sarvam/translate";
import { getServiceKey } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Translates one text ({ text }) or several ({ texts }) into English, Malayalam or Hindi. */
export async function POST(req: NextRequest) {
  // Only the signed-in owner: each call is charged to their Sarvam account.
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  }

  const apiKey = await getServiceKey("sarvam").catch(() => null);
  if (!apiKey) return json({ error: "not_configured", message: "Translation needs a Sarvam key. Add it in Setup." }, 503);

  const body = (await req.json().catch(() => null)) as { text?: unknown; texts?: unknown; target?: unknown } | null;
  const single = typeof body?.text === "string";
  const texts: unknown[] = single ? [body!.text] : Array.isArray(body?.texts) ? body.texts : [];
  const target = body?.target;
  if (!texts.length || !texts.every((t): t is string => typeof t === "string" && t.trim() !== "") || !isLanguage(target)) {
    return json({ error: "bad_request", message: "There's nothing to translate." }, 400);
  }
  if (texts.length > MAX_TRANSLATE_ITEMS || texts.join("").length > MAX_TRANSLATE_CHARS) {
    return json({ error: "too_long", message: "That's too long to translate." }, 413);
  }

  try {
    const out = await translateMany(texts, target, apiKey);
    return json(single ? { ok: true, text: out[0] } : { ok: true, texts: out }, 200);
  } catch (e) {
    const message = e instanceof SarvamError ? e.message : "Couldn't translate that just now. Try again.";
    console.error("[translate]", message);
    return json({ error: "failed", message }, 502);
  }
}
