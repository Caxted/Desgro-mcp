/** Reading text aloud with Sarvam AI (text-to-speech). Server only. */
import { SarvamError, sarvamPost, sarvamProblem } from "./http";
import { scriptLanguage, type Language } from "./languages";
import { splitText } from "./translate";

/** Speech is charged by the letter, so one press reads at most this much. */
export const MAX_SPEECH_CHARS = 5000;
/** Sarvam's limit for one request. */
export const SPEECH_CHUNK_CHARS = 2500;

/**
 * Returns the sound as base64 MP3 pieces, to be played one after another. `hint` is the language of the whole
 * answer, for a piece with no letters of its own ("₹12,000."), so the voice doesn't switch halfway.
 */
export async function speak(text: string, apiKey: string, fetchImpl: typeof fetch = fetch, hint?: Language): Promise<string[]> {
  const language = hint && !/\p{L}/u.test(text) ? hint : scriptLanguage(text);
  const audio: string[] = [];
  for (const piece of splitText(text.slice(0, MAX_SPEECH_CHARS), SPEECH_CHUNK_CHARS)) {
    const body = (await sarvamPost(
      "/text-to-speech",
      { text: piece, target_language_code: language, model: "bulbul:v3", output_audio_codec: "mp3" },
      apiKey,
      fetchImpl
    )) as { audios?: unknown[] } | null;
    const sound = body?.audios?.[0];
    if (typeof sound !== "string") throw new SarvamError(sarvamProblem(502));
    audio.push(sound);
  }
  return audio;
}
