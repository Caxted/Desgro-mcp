/** The languages the app offers. Safe to import in the browser: no keys, no network. */

export const LANGUAGES = ["en-IN", "ml-IN", "hi-IN"] as const;
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE_NAMES: Record<Language, string> = { "en-IN": "English", "ml-IN": "മലയാളം", "hi-IN": "हिन्दी" };

export const isLanguage = (value: unknown): value is Language => LANGUAGES.includes(value as Language);

/** Which of the three a piece of text is written in, judged by its script. */
export function scriptLanguage(text: string): Language {
  const malayalam = text.match(/[\u0D00-\u0D7F]/g)?.length ?? 0;
  const devanagari = text.match(/[\u0900-\u097F]/g)?.length ?? 0;
  if (malayalam === 0 && devanagari === 0) return "en-IN";
  return malayalam >= devanagari ? "ml-IN" : "hi-IN";
}
