/**
 * Settings for the in-app assistant. It runs on an Anthropic key that belongs to whoever owns this site,
 * so what it costs is billed to them, not to us.
 */

/** Opus 5.5: the most capable model that is still quick enough for chat. Set CHAT_MODEL=claude-sonnet-5-5 to halve the price. */
export const DEFAULT_CHAT_MODEL = "claude-opus-5-5";

export const chatApiKey = (): string | null => process.env.ANTHROPIC_API_KEY?.trim() || null;

export const chatConfigured = (): boolean => chatApiKey() !== null;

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
