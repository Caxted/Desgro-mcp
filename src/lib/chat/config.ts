import { getAnthropicKey } from "@/lib/settings";

/**
 * Settings for the in-app assistant. It runs on an Anthropic key that belongs to whoever owns this site,
 * so what it costs is billed to them, not to us. The owner pastes the key into Setup (step 4); the
 * ANTHROPIC_API_KEY environment variable still works as a fallback.
 */

/** Opus 5.5: the most capable model that is still quick enough for chat. Set CHAT_MODEL=claude-sonnet-5-5 to halve the price. */
export const DEFAULT_CHAT_MODEL = "claude-opus-5-5";

/** The key to use, or null if there isn't one. Throws only if the place it is kept can't be reached. */
export const chatApiKey = (): Promise<string | null> => getAnthropicKey();

/** Is there a key? (If the place it is kept can't be reached, say no rather than break the page.) */
export const chatConfigured = async (): Promise<boolean> => (await chatApiKey().catch(() => null)) !== null;

export function chatModel(): string {
  const chosen = process.env.CHAT_MODEL?.trim();
  return chosen && /^[a-z0-9][a-z0-9.\-]{2,80}$/i.test(chosen) ? chosen : DEFAULT_CHAT_MODEL;
}

/** A reply this long is the ceiling. Replies are a few sentences; the rest of the room is for the model's thinking. */
export const MAX_REPLY_TOKENS = 8000;

/** Tool rounds in one answer, so a confused model can't loop forever on the owner's bill. */
export const MAX_TOOL_ROUNDS = 8;

/** The most recent messages sent with each question. Older ones are dropped to keep the cost steady. */
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_MESSAGE_CHARS = 4000;

/** Models from the 5 family take an effort setting. Older ones reject it, so it is only sent where it is known to work. */
export const takesEffort = (model: string): boolean => /^claude-(opus|sonnet|haiku|fable|mythos)-5/.test(model);
