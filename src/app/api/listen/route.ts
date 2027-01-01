import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { SarvamError } from "@/lib/sarvam/http";
import { MAX_AUDIO_BYTES, audioType, listen } from "@/lib/sarvam/listen";
import { clientNames } from "@/lib/sarvam/names";
import { getServiceKey } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Takes a short recording (the request body) and returns the words in it. The recording is not kept. */
export async function POST(req: NextRequest) {
  // Only the signed-in owner: each call is charged to their Sarvam account.
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  // A page on another site can't send a body of an audio type with the owner's cookie, so this also closes that door.
  const type = audioType(req.headers.get("content-type"));
  if (!type) return json({ error: "bad_request", message: "That recording wasn't understood." }, 400);

  const apiKey = await getServiceKey("sarvam").catch(() => null);
  if (!apiKey) return json({ error: "not_configured", message: "Voice input needs a Sarvam key. Add it in Setup." }, 503);

  const tooLong = () => json({ error: "too_long", message: "That recording is too long." }, 413);
  if (Number(req.headers.get("content-length")) > MAX_AUDIO_BYTES) return tooLong();
  const audio = await req.arrayBuffer();
  if (!audio.byteLength) return json({ error: "bad_request", message: "Nothing was recorded. Try again." }, 400);
  if (audio.byteLength > MAX_AUDIO_BYTES) return tooLong();

  try {
    return json({ ok: true, text: await listen(audio, type, apiKey, fetch, await clientNames()) }, 200);
  } catch (e) {
    const known = e instanceof SarvamError ? e : null;
    const unclear = known?.status === 400 || known?.status === 422;
    const message = unclear
      ? "Sarvam couldn't make out that recording. Try again, speaking for a second or more."
      : (known?.message ?? "Couldn't write that down just now. Try again.");
    console.error("[listen]", known ? `${known.status} ${known.detail}` : e);
    return json({ error: "failed", message }, 502);
  }
}
