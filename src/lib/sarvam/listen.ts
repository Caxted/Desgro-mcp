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

/** Sarvam's limits for the words it is told to listen out for. */
export const MAX_KEYTERMS = 50;
const MAX_KEYTERM_CHARS = 64;
/** Everyday words of this business that often come out wrong. The clients' own names are added to these. */
const COMMON_TERMS = ["Nila", "DesGro", "Google Meet", "WhatsApp", "follow-up", "invoice", "quotation", "GST", "Tally", "lakh", "crore", "PDF", "Excel"];

/** The words to listen out for: the common ones, then the names, without repeats and within Sarvam's limits. */
export function keyterms(names: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...COMMON_TERMS, ...names]) {
    const term = String(raw).replace(/\s+/g, " ").trim();
    if (!term || term.length > MAX_KEYTERM_CHARS || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
    if (out.length === MAX_KEYTERMS) break;
  }
  return out;
}

/** The words in a recording of up to 30 seconds, in whichever language was spoken. `names` helps with spelling them. */
export async function listen(
  audio: ArrayBuffer,
  type: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  names: string[] = []
): Promise<string> {
  const upload = (hints: boolean) => {
    const form = new FormData();
    form.set("file", new Blob([audio], { type }), `speech.${ENDINGS[type]}`);
    form.set("model", "saaras:v4");
    if (hints) {
      // People here mix English into Malayalam and Hindi: English words come back in English, the rest in its own script.
      form.set("mode", "codemix");
      form.set("keyterms", JSON.stringify(keyterms(names)));
    }
    return sarvamPost("/speech-to-text", form, apiKey, fetchImpl);
  };
  let body: { transcript?: unknown } | null;
  try {
    body = (await upload(true)) as typeof body;
  } catch (e) {
    // If Sarvam won't take the hints, ask the plain way rather than lose what was said.
    if (!(e instanceof SarvamError && (e.status === 400 || e.status === 422))) throw e;
    body = (await upload(false)) as typeof body;
  }
  if (typeof body?.transcript !== "string") throw new SarvamError(sarvamProblem(502));
  return body.transcript.trim();
}
