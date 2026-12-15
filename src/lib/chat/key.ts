import Anthropic from "@anthropic-ai/sdk";

/**
 * Checking an Anthropic key before it is saved. Pure logic plus one free request, so it can be tested
 * without a network (pass a fake `fetch`).
 */

/** The shape of every Anthropic API key. A quick check that catches pasting the wrong thing. */
const KEY_SHAPE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

/**
 * Tidies what was pasted (spaces, a line break, quotes around it) and returns the key, or null if it
 * doesn't look like one. It never throws and never echoes the input back.
 */
export function cleanApiKey(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 400) return null;
  const tidy = input.trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  return KEY_SHAPE.test(tidy) ? tidy : null;
}

export type KeyCheck =
  | { ok: true }
  | { ok: false; why: "refused" | "unreachable" | "other"; message: string };

/**
 * Asks Anthropic for the list of models, using the key. That request is free (no tokens, no charge) and
 * is refused for a wrong or switched-off key, which is exactly what we want to find out.
 */
export async function verifyApiKey(apiKey: string, fetchImpl?: typeof fetch): Promise<KeyCheck> {
  try {
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 15_000, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
    await client.models.list({ limit: 1 });
    return { ok: true };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return {
        ok: false,
        why: "refused",
        message: "Anthropic didn't accept that key. Check that you copied all of it, and that it hasn't been deleted or switched off.",
      };
    }
    if (e instanceof Anthropic.APIConnectionError) {
      return { ok: false, why: "unreachable", message: "Couldn't reach Anthropic to check the key. Please try again in a minute." };
    }
    return { ok: false, why: "other", message: "Anthropic couldn't check the key just now. Please try again in a minute." };
  }
}
