import Anthropic from "@anthropic-ai/sdk";
import { ProviderError } from "@/lib/ai/compat";

/**
 * What the owner sees when the assistant itself can't be reached. Never the raw error: it can contain
 * request details, and it means nothing to them. Whoever runs the site finds the real cause in the server log.
 */
export function plainAssistantError(e: unknown): string {
  if (e instanceof ProviderError) return e.message; // ChatGPT and Gemini failures arrive already in plain words
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return "Anthropic refused the assistant's key. Open Setup and paste a new one in step 4.";
  }
  if (e instanceof Anthropic.RateLimitError) {
    return "The assistant is busy right now. Try again in a minute.";
  }
  if (e instanceof Anthropic.BadRequestError && /credit balance|billing|payment/i.test(e.message)) {
    return "The Anthropic account that pays for the assistant has run out of credit. Add credit at console.anthropic.com, then try again.";
  }
  if (e instanceof Anthropic.NotFoundError) {
    return "The assistant isn't set up with a model that exists. Ask whoever set up this site to check it.";
  }
  if (e instanceof Anthropic.APIConnectionError) {
    return "Couldn't reach the assistant. Check your internet connection and try again.";
  }
  if (e instanceof Anthropic.APIError && typeof e.status === "number" && e.status >= 500) {
    return "The assistant's service is having trouble. Try again in a minute.";
  }
  return "Something went wrong with the assistant. Try again, and if it keeps happening, tell whoever set up this site.";
}

/** The real cause, for the server log: no request content, and anything shaped like a key is blanked out. */
export function errorForLog(e: unknown): string {
  const text =
    e instanceof ProviderError
      ? `${e.name}: ${e.detail || e.message}`
      : e instanceof Anthropic.APIError
      ? `${e.name} (${e.status ?? "no status"}): ${e.message}`
      : e instanceof Error
        ? `${e.name}: ${e.message}`
        : String(e);
  return text
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, "sk-ant-…")
    .replace(/\bsk[-_](?!ant-)[A-Za-z0-9_*-]{8,}/g, "sk-…")
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "AIza…")
    .slice(0, 300);
}
