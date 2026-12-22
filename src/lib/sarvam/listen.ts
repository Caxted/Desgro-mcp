/** Writing down what was said, with Sarvam AI (speech-to-text). Server only. */
import { SarvamError, sarvamPost, sarvamProblem } from "./http";

/** Half a minute of any of the kinds below is far smaller than this. */
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/** What browsers record in, with the file ending to send it as. */
const ENDINGS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
};

/** "audio/webm;codecs=opus" becomes "audio/webm". Null for anything that isn't a kind we take. */
export function audioType(header: string | null): string | null {
  const type = (header ?? "").split(";")[0].trim().toLowerCase();
  return type.startsWith("audio/") && ENDINGS[type] ? type : null;
}

/** The words in a recording of up to 30 seconds, in whichever language was spoken. */
export async function listen(audio: ArrayBuffer, type: string, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const form = new FormData();
  form.set("file", new Blob([audio], { type }), `speech.${ENDINGS[type]}`);
  form.set("model", "saaras:v4");
  const body = (await sarvamPost("/speech-to-text", form, apiKey, fetchImpl)) as { transcript?: unknown } | null;
  if (typeof body?.transcript !== "string") throw new SarvamError(sarvamProblem(502));
  return body.transcript.trim();
}
