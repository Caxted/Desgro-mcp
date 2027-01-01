/** The two voices the app can read in. Safe to import in the browser: no keys, no network. */

export const VOICES = ["male", "female"] as const;
export type Voice = (typeof VOICES)[number];

export const isVoice = (value: unknown): value is Voice => VOICES.includes(value as Voice);
