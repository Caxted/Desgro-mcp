/** Checking an OpenAI or Gemini key before it is saved, and picking a model it can use. */
import type { KeyCheck } from "@/lib/chat/key";
import { MODEL_PREFERENCES, PROVIDER_INFO, type OtherProvider } from "./providers";

const MODEL_LIST: Record<OtherProvider, string> = {
  openai: "https://api.openai.com/v1/models",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/models",
};
const KEY_SHAPE: Record<OtherProvider, RegExp> = {
  openai: /^sk-(?!ant-)[A-Za-z0-9_-]{20,300}$/,
  gemini: /^[A-Za-z0-9_.-]{20,300}$/,
};

export function cleanProviderKey(provider: OtherProvider, input: unknown): string | null {
  if (typeof input !== "string" || input.length > 400) return null;
  const tidy = input.trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  return KEY_SHAPE[provider].test(tidy) ? tidy : null;
}

export const cleanModelName = (input: unknown): string | null => {
  const name = typeof input === "string" ? input.trim() : "";
  return /^[A-Za-z0-9][A-Za-z0-9._-]{2,80}$/.test(name) ? name : null;
};

export type ModelCheck = { ok: true; model: string } | Extract<KeyCheck, { ok: false }>;

/**
 * Asks for the list of models (free, no tokens used). That tells us the key works and which model to use:
 * the one the owner typed, or else the first of ours that the key can reach.
 */
export async function checkKeyAndModel(
  provider: OtherProvider,
  apiKey: string,
  wanted: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<ModelCheck> {
  const { company } = PROVIDER_INFO[provider];
  let res: Response;
  try {
    res = await fetchImpl(MODEL_LIST[provider], { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    return { ok: false, why: "unreachable", message: `Couldn't reach ${company} to check the key. Please try again in a minute.` };
  }
  // Google answers a wrong key with 400.
  if (res.status === 401 || res.status === 403 || (provider === "gemini" && res.status === 400)) {
    return { ok: false, why: "refused", message: `${company} didn't accept that key. Check that you copied all of it, and that it hasn't been switched off.` };
  }
  const body = (await res.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
  if (!res.ok || !Array.isArray(body?.data)) {
    return { ok: false, why: "other", message: `${company} couldn't check the key just now. Please try again in a minute.` };
  }
  const available = new Set(body.data.map((m) => String(m.id ?? "").replace(/^models\//, "")));
  const model = wanted ? (available.has(wanted) ? wanted : null) : MODEL_PREFERENCES[provider].find((m) => available.has(m)) ?? null;
  if (model) return { ok: true, model };
  return {
    ok: false,
    why: "other",
    message: wanted
      ? `The key is fine, but it can't use a model called "${wanted}".`
      : "The key is fine, but it can't use any of the models this app knows. Type a model name in the Model box and save again.",
  };
}
