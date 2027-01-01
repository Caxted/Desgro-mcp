/**
 * Sharing to WhatsApp. The app never sends anything there itself: it opens WhatsApp with the words written out,
 * and the owner picks who gets them and presses send. Pure text logic, for the browser and the server.
 */

/**
 * WhatsApp publishes no limit for the words in one of its links, so this is a careful one: Malayalam and Hindi take
 * about nine characters of address per letter. Longer answers are shared another way (components/whatsapp-share.tsx).
 */
export const MAX_LINK_CHARS = 6000;

/** Half an emoji left by a cut would make the address impossible to write. */
const whole = (text: string) => text.replace(/\p{Cs}/gu, "\uFFFD").trim();

export const fitsInLink = (text: string): boolean => encodeURIComponent(whole(text)).length <= MAX_LINK_CHARS;

/** The link that opens WhatsApp with these words. Too long a text is cut, and shows that it was. */
export function whatsappUrl(text: string): string {
  let words = whole(text);
  if (!fitsInLink(words)) {
    let letters = Array.from(words); // whole characters, never half of one
    do letters = letters.slice(0, Math.floor(letters.length * 0.9));
    while (letters.length && !fitsInLink(`${letters.join("")}…`));
    words = `${letters.join("")}…`;
  }
  return `https://wa.me/?text=${encodeURIComponent(words)}`;
}

/** A Google Meet to pass on. */
export type MeetShare = { url: string; title: string; when: string };

export const meetInvite = ({ title, when, url }: MeetShare): string => [title, when, `Google Meet: ${url}`].filter(Boolean).join("\n");
