/** Checking a Sarvam key before it is saved. */
import type { KeyCheck } from "@/lib/chat/key";

/** Tidies what was pasted and returns the key, or null if it can't be one. Never echoes the input back. */
export function cleanSarvamKey(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 300) return null;
  const tidy = input.trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  return /^[A-Za-z0-9_-]{20,200}$/.test(tidy) ? tidy : null;
}

/**
 * Sends an empty request. It costs nothing: with a good key Sarvam complains that there is nothing to
 * translate, and with a bad one it refuses the key.
 */
export async function verifySarvamKey(apiKey: string, fetchImpl: typeof fetch = fetch): Promise<KeyCheck> {
  let status: number;
  try {
    const res = await fetchImpl("https://api.sarvam.ai/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-subscription-key": apiKey },
      body: "{}",
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
  } catch {
    return { ok: false, why: "unreachable", message: "Couldn't reach Sarvam to check the key. Please try again in a minute." };
  }
  if (status === 400 || status === 422) return { ok: true };
  if (status === 401 || status === 403) {
    return { ok: false, why: "refused", message: "Sarvam didn't accept that key. Copy it again with the copy button, all of it and nothing else." };
  }
  return { ok: false, why: "other", message: "Sarvam couldn't check the key just now. Please try again in a minute." };
}
