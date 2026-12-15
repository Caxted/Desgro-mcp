import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { cleanApiKey, verifyApiKey } from "@/lib/chat/key";
import { canSaveConnection, keyHint, removeAnthropicKey, saveAnthropicKey } from "@/lib/settings";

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
 * Saves the assistant's Anthropic key, pasted into Setup by the owner. The key is checked with Anthropic first
 * (a free request), then stored sealed. It is never sent back to the browser: only its last four characters.
 */
export async function POST(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;

  if (!canSaveConnection()) {
    return json(
      {
        error: "no_storage",
        message:
          "This site can't remember settings yet, so it can't keep the key. Whoever set the site up needs to switch on storage first (see the note at the top of Setup).",
      },
      503
    );
  }

  let body: { key?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    /* handled as "not a key" below */
  }
  const apiKey = cleanApiKey(body.key);
  if (!apiKey) {
    return json(
      { error: "bad_key", message: "That doesn't look like an Anthropic key. It is a long line of letters and numbers that starts with sk-ant-." },
      400
    );
  }

  const check = await verifyApiKey(apiKey);
  if (!check.ok) return json({ error: check.why, message: check.message }, check.why === "refused" ? 400 : 502);

  try {
    await saveAnthropicKey(apiKey);
  } catch (e) {
    console.error("[setup] Couldn't save the assistant key:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "save_failed", message: "The key is fine, but it couldn't be saved. Please try again in a minute." }, 500);
  }
  return json({ ok: true, hint: keyHint(apiKey) }, 200);
}

/** Forgets the key that was pasted into Setup. */
export async function DELETE(req: NextRequest) {
  const blocked = refuse(req);
  if (blocked) return blocked;
  try {
    await removeAnthropicKey();
  } catch (e) {
    console.error("[setup] Couldn't remove the assistant key:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "remove_failed", message: "The key couldn't be removed just now. Please try again in a minute." }, 500);
  }
  return json({ ok: true }, 200);
}
