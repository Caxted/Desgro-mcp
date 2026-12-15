import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/chat/config";

export type ChatMessage = { role: "user" | "assistant"; content: string };

/**
 * What the browser sends is only ever plain text for each side of the conversation. It is checked, trimmed
 * to the most recent messages (so the cost per question stays steady) and made to start with the owner's
 * words, which is what the API requires. Returns null when there is nothing to answer.
 */
export function cleanHistory(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw)) return null;
  const messages: ChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim();
    if (!text) continue; // an empty bubble (say, a cancelled answer) is just skipped
    if (text.length > MAX_MESSAGE_CHARS) return null;
    messages.push({ role, content: text });
  }
  const recent = messages.slice(-MAX_HISTORY_MESSAGES);
  while (recent.length > 0 && recent[0].role !== "user") recent.shift();
  if (recent.length === 0 || recent[recent.length - 1].role !== "user") return null;
  return recent;
}
