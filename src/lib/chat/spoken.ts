/** Cutting an answer into pieces to say aloud while the rest is still being written. Pure logic. */

/** After the first sentence, short ones are joined so the voice isn't chopped up (and there are fewer requests). */
const MIN_PIECE = 120;

/** Bullets, stars and links are for the eye. */
export const forSpeech = (text: string): string =>
  text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s*(?:[-•*]|#+)\s+/gm, "")
    .replace(/\*+/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();

/**
 * The next piece of `text` that is ready to be said, starting at `from`. Null while the sentence is unfinished.
 * The very first piece is a single sentence, so the voice starts as early as possible.
 */
export function nextPiece(text: string, from: number, finished: boolean): { piece: string; end: number } | null {
  const rest = text.slice(from);
  const least = from === 0 ? 1 : MIN_PIECE;
  // A sentence ends at . ! ? or । followed by a space (so not inside 3.50, or after "Rs." or "1."), or at a line break.
  for (const m of rest.matchAll(/[.!?।]+(?=\s)|\n+/g)) {
    const end = m.index + m[0].length;
    if (/(^|[\s(])(rs|no|mr|mrs|ms|dr|cr|st|vs|\d{1,2})\.$/i.test(rest.slice(0, end))) continue;
    if (rest.slice(0, end).trim().length >= least) return { piece: rest.slice(0, end), end: from + end };
  }
  return finished && rest.trim() ? { piece: rest, end: text.length } : null;
}
