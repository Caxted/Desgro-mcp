/** Reading text aloud with Sarvam AI (text-to-speech). Server only. */
import { SarvamError, sarvamPost, sarvamProblem } from "./http";
import { scriptLanguage, type Language } from "./languages";
import { splitText } from "./translate";
import type { Voice } from "./voices";

/** Speech is charged by the letter, so one press reads at most this much. */
export const MAX_SPEECH_CHARS = 5000;
/** Sarvam's limit for one request. */
export const SPEECH_CHUNK_CHARS = 2500;

/**
 * The woman's voice Sarvam recommends for each language. The man's voice needs no name: it is the one Sarvam uses
 * when none is given ("shubh").
 */
const FEMALE_SPEAKERS: Record<Language, string> = { "en-IN": "ishita", "hi-IN": "priya", "ml-IN": "pooja" };

async function say(ask: object, apiKey: string, fetchImpl: typeof fetch): Promise<unknown> {
  try {
    // Preprocessing reads numbers, dates and rupees the way people say them.
    return await sarvamPost("/text-to-speech", { ...ask, enable_preprocessing: true }, apiKey, fetchImpl);
  } catch (e) {
    // If Sarvam won't take that, ask the plain way rather than stay silent.
    if (!(e instanceof SarvamError && e.status === 400)) throw e;
    return sarvamPost("/text-to-speech", ask, apiKey, fetchImpl);
  }
}

/**
 * Returns the sound as base64 MP3 pieces, to be played one after another. `hint` is the language of the whole
 * answer, for a piece with no letters of its own ("₹12,000."), so the voice doesn't switch halfway.
 * `latin` says what words in English letters are when they aren't English: Manglish or Hinglish.
 */
export async function speak(
  text: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  hint?: Language,
  voice: Voice = "male",
  latin?: Language
): Promise<string[]> {
  const meant = (script: Language) => (script === "en-IN" ? (latin ?? script) : script);
  const language = meant(hint && !/\p{L}/u.test(text) ? hint : scriptLanguage(text));
  // Chosen once for the whole answer, so a sentence in another language doesn't change who is speaking.
  const speaker = voice === "female" ? FEMALE_SPEAKERS[hint ? meant(hint) : language] : undefined;
  const audio: string[] = [];
  for (const piece of splitText(text.slice(0, MAX_SPEECH_CHARS), SPEECH_CHUNK_CHARS)) {
    const ask = { text: piece, target_language_code: language, model: "bulbul:v3", output_audio_codec: "mp3", ...(speaker ? { speaker } : {}) };
    const body = (await say(ask, apiKey, fetchImpl)) as { audios?: unknown[] } | null;
    const sound = body?.audios?.[0];
    if (typeof sound !== "string") throw new SarvamError(sarvamProblem(502));
    audio.push(sound);
  }
  return audio;
}
