/**
 * Translating with Sarvam AI. Pure logic plus the request itself, so it can be tested without a network
 * (pass a fake `fetch`). Server only.
 *
 * The model is sarvam-translate:v1 because it keeps separate lines separate. The other one (mayura) runs
 * them together, which would flatten lists and make it impossible to translate several labels in one request.
 */
import { SarvamError, sarvamPost, sarvamProblem } from "./http";
import { scriptLanguage, type Language } from "./languages";

/** The longest text one request from the page may translate. */
export const MAX_TRANSLATE_CHARS = 8000;
export const MAX_TRANSLATE_ITEMS = 100;
/** Sarvam's limit for one request to this model. */
export const CHUNK_CHARS = 2000;
/** Small groups: in big ones the model is more likely to run two lines together. */
export const LINES_PER_REQUEST = 8;
const AT_ONCE = 4;

/** Cuts text into pieces within the limit, at a line break, sentence end or space where there is one. */
export function splitText(text: string, limit = CHUNK_CHARS): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const head = rest.slice(0, limit + 1);
    const at = [head.lastIndexOf("\n"), head.lastIndexOf(". ") + 1, head.lastIndexOf("। ") + 1, head.lastIndexOf(" ")].find(
      (i) => i > limit / 2
    );
    const cut = at ?? limit;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

async function request(input: string, target: Language, apiKey: string, fetchImpl: typeof fetch): Promise<string> {
  const body = (await sarvamPost(
    "/translate",
    {
      input,
      source_language_code: scriptLanguage(input),
      target_language_code: target,
      model: "sarvam-translate:v1",
      mode: "formal",
    },
    apiKey,
    fetchImpl
  )) as { translated_text?: unknown } | null;
  if (typeof body?.translated_text !== "string") throw new SarvamError(sarvamProblem(502));
  return body.translated_text;
}

/** Lines in the same language, grouped so each group fits in one request. */
function batches(lines: string[]): string[][] {
  const groups = new Map<Language, string[][]>();
  for (const line of lines) {
    const source = scriptLanguage(line);
    const list = groups.get(source) ?? [[]];
    const last = list[list.length - 1];
    if (last.length >= LINES_PER_REQUEST || (last.length && last.join("\n").length + 1 + line.length > CHUNK_CHARS)) list.push([line]);
    else last.push(line);
    groups.set(source, list);
  }
  return [...groups.values()].flat();
}

/**
 * Translates lines of one language in a single request. If they don't come back one for one (half sentences
 * tend to get joined), the group is halved and tried again, so only the awkward lines cost extra requests.
 */
async function together(lines: string[], target: Language, apiKey: string, fetchImpl: typeof fetch, done: Map<string, string>) {
  if (lines.length === 1) {
    const parts: string[] = [];
    for (const piece of splitText(lines[0])) parts.push(await request(piece, target, apiKey, fetchImpl));
    done.set(lines[0], parts.join(" "));
    return;
  }
  const out = (await request(lines.join("\n"), target, apiKey, fetchImpl)).split("\n").filter((l) => l.trim());
  if (out.length === lines.length) {
    lines.forEach((line, i) => done.set(line, out[i].trim()));
    return;
  }
  const half = Math.ceil(lines.length / 2);
  await Promise.all([lines.slice(0, half), lines.slice(half)].map((part) => together(part, target, apiKey, fetchImpl, done)));
}

/**
 * Translates several texts at once, line for line, so lists and paragraphs keep their shape. Lines that are
 * already in the target language (or have no words, such as an amount) are left alone and cost nothing.
 */
export async function translateMany(
  texts: string[],
  target: Language,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<string[]> {
  const wanted = [...new Set(texts.flatMap((t) => t.split("\n")).map((l) => l.trim()))].filter(
    (line) => /\p{L}/u.test(line) && scriptLanguage(line) !== target
  );
  const done = new Map<string, string>();

  const queue = batches(wanted);
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let batch = queue.shift(); batch; batch = queue.shift()) await together(batch, target, apiKey, fetchImpl, done);
    })
  );

  return texts.map((text) =>
    text
      .split("\n")
      .map((line) => {
        const key = line.trim();
        const translated = done.get(key);
        return translated === undefined ? line : line.replace(key, () => translated);
      })
      .join("\n")
  );
}

export const translate = async (text: string, target: Language, apiKey: string, fetchImpl: typeof fetch = fetch) =>
  (await translateMany([text], target, apiKey, fetchImpl))[0];
