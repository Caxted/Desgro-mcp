import Anthropic from "@anthropic-ai/sdk";
import { compatClient, type AssistantClient } from "@/lib/ai/compat";
import { MODEL_PREFERENCES, type Provider } from "@/lib/ai/providers";
import { getAnthropicKey, getProvider, getSavedModel, getServiceKey } from "@/lib/settings";

/**
 * Settings for the in-app assistant. It runs on a key that belongs to whoever owns this site (Anthropic,
 * OpenAI or Google, chosen in Setup step 4), so what it costs is billed to them, not to us. The environment
 * variables ANTHROPIC_API_KEY, OPENAI_API_KEY and GEMINI_API_KEY still work as a fallback.
 */

/** Opus 5.5: the most capable model that is still quick enough for chat. Set CHAT_MODEL=claude-sonnet-5-5 to halve the price. */
export const DEFAULT_CHAT_MODEL = "claude-opus-5-5";

/** The key to use, or null if there isn't one. Throws only if the place it is kept can't be reached. */
export async function chatApiKey(): Promise<string | null> {
  const provider = await getProvider();
  return provider === "anthropic" ? getAnthropicKey() : getServiceKey(provider);
}

/** Is there a key? (If the place it is kept can't be reached, say no rather than break the page.) */
export const chatConfigured = async (): Promise<boolean> => (await chatApiKey().catch(() => null)) !== null;

export function chatModel(): string {
  const chosen = process.env.CHAT_MODEL?.trim();
  return chosen && /^[a-z0-9][a-z0-9.\-]{2,80}$/i.test(chosen) ? chosen : DEFAULT_CHAT_MODEL;
}

export type Assistant = { provider: Provider; client: AssistantClient; model: string };

/** The assistant the owner chose, ready to ask, or null if it has no key yet. */
export async function openAssistant(): Promise<Assistant | null> {
  const provider = await getProvider();
  const apiKey = await chatApiKey();
  if (!apiKey) return null;
  if (provider === "anthropic") return { provider, client: new Anthropic({ apiKey }), model: chatModel() };
  const model = (await getSavedModel(provider)) ?? MODEL_PREFERENCES[provider][0];
  return { provider, client: compatClient(provider, apiKey), model };
}

/** A reply this long is the ceiling. Replies are a few sentences; the rest of the room is for the model's thinking. */
export const MAX_REPLY_TOKENS = 8000;

/** Tool rounds in one answer, so a confused model can't loop forever on the owner's bill. */
export const MAX_TOOL_ROUNDS = 8;

/** The most recent messages sent with each question. Older ones are dropped to keep the cost steady. */
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_MESSAGE_CHARS = 8000; // a long question plus the notes about cards (see told.ts)

/** Models from the 5 family take an effort setting. Older ones reject it, so it is only sent where it is known to work. */
export const takesEffort = (model: string): boolean => /^claude-(opus|sonnet|haiku|fable|mythos)-5/.test(model);
