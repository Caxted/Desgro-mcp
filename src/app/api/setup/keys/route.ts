import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { checkKeyAndModel, cleanModelName, cleanProviderKey } from "@/lib/ai/keys";
import { PROVIDER_INFO } from "@/lib/ai/providers";
import { cleanSarvamKey, verifySarvamKey } from "@/lib/sarvam/key";
import { canSaveConnection, keyHint, removeServiceKey, saveModel, saveServiceKey, type ServiceName } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const isService = (v: unknown): v is ServiceName => v === "openai" || v === "gemini" || v === "sarvam";

/** Both methods need the signed-in cookie and a JSON body, so another website can't trigger them. */
async function read(req: NextRequest): Promise<Response | { service: ServiceName; key?: unknown; model?: unknown }> {
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  }
  const body = (await req.json().catch(() => null)) as { service?: unknown; key?: unknown; model?: unknown } | null;
  if (!body || !isService(body.service)) return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  return { ...body, service: body.service };
}

/**
 * Saves an OpenAI, Gemini or Sarvam key pasted into Setup. It is checked first (a free request), then stored
 * sealed. It is never sent back to the browser: only its last four characters.
 */
export async function POST(req: NextRequest) {
  const input = await read(req);
  if (input instanceof Response) return input;
  const { service } = input;

  if (!canSaveConnection()) {
    return json({ error: "no_storage", message: "This site can't remember settings yet, so it can't keep the key. See the note at the top of Setup." }, 503);
  }

  const company = service === "sarvam" ? "Sarvam" : PROVIDER_INFO[service].company;
  const apiKey = service === "sarvam" ? cleanSarvamKey(input.key) : cleanProviderKey(service, input.key);
  if (!apiKey) return json({ error: "bad_key", message: `That doesn't look like a ${company} key. Copy it again with the copy button.` }, 400);

  let model: string | null = null;
  if (service === "sarvam") {
    const check = await verifySarvamKey(apiKey);
    if (!check.ok) return json({ error: check.why, message: check.message }, check.why === "refused" ? 400 : 502);
  } else {
    const wanted = typeof input.model === "string" && input.model.trim() ? cleanModelName(input.model) : null;
    if (typeof input.model === "string" && input.model.trim() && !wanted) {
      return json({ error: "bad_model", message: "That model name doesn't look right." }, 400);
    }
    const check = await checkKeyAndModel(service, apiKey, wanted);
    if (!check.ok) return json({ error: check.why, message: check.message }, check.why === "unreachable" ? 502 : 400);
    model = check.model;
  }

  try {
    await saveServiceKey(service, apiKey);
    if (service !== "sarvam" && model) await saveModel(service, model);
  } catch (e) {
    console.error("[setup] Couldn't save a key:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "save_failed", message: "The key is fine, but it couldn't be saved. Please try again in a minute." }, 500);
  }
  return json({ ok: true, hint: keyHint(apiKey), model }, 200);
}

/** Forgets a key that was pasted into Setup. */
export async function DELETE(req: NextRequest) {
  const input = await read(req);
  if (input instanceof Response) return input;
  try {
    await removeServiceKey(input.service);
  } catch (e) {
    console.error("[setup] Couldn't remove a key:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "remove_failed", message: "The key couldn't be removed just now. Please try again in a minute." }, 500);
  }
  return json({ ok: true }, 200);
}
