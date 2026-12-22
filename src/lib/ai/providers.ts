/** The AI services the owner can choose for the assistant. Safe to import in the browser. */

export const PROVIDERS = ["anthropic", "openai", "gemini"] as const;
export type Provider = (typeof PROVIDERS)[number];
export type OtherProvider = Exclude<Provider, "anthropic">;

export const isProvider = (value: unknown): value is Provider => PROVIDERS.includes(value as Provider);

export const PROVIDER_INFO: Record<Provider, { product: string; company: string; keysUrl: string; placeholder: string }> = {
  anthropic: { product: "Claude", company: "Anthropic", keysUrl: "https://console.anthropic.com/settings/keys", placeholder: "sk-ant-…" },
  openai: { product: "ChatGPT", company: "OpenAI", keysUrl: "https://platform.openai.com/api-keys", placeholder: "sk-…" },
  gemini: { product: "Gemini", company: "Google", keysUrl: "https://aistudio.google.com/apikey", placeholder: "Paste your Gemini key" },
};

/**
 * Models to use, best choice first. The first one the owner's key can actually reach is picked, so a key
 * without the newest model still works. Claude keeps its own setting (see lib/chat/config.ts).
 */
export const MODEL_PREFERENCES: Record<OtherProvider, string[]> = {
  openai: ["gpt-6.2-sol", "gpt-6-luna", "gpt-6.3-astra"],
  gemini: ["gemini-helium", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"],
};
