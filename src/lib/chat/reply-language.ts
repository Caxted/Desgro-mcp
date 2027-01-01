/** The language Nila answers in, chosen under the chat. Safe to import in the browser: no keys, no network. */
import type { Language } from "@/lib/sarvam/languages";

/** "en-ml" and "en-hi" are Manglish and Hinglish: Malayalam and Hindi typed in English letters. */
export const REPLY_LANGUAGES = ["en", "ml", "hi", "en-ml", "en-hi"] as const;
export type ReplyLanguage = (typeof REPLY_LANGUAGES)[number];

export const DEFAULT_REPLY_LANGUAGE: ReplyLanguage = "ml";

export const REPLY_LANGUAGE_NAMES: Record<ReplyLanguage, string> = {
  en: "English",
  ml: "Malayalam (മലയാളം)",
  hi: "Hindi (हिन्दी)",
  "en-ml": "English + Malayalam",
  "en-hi": "English + Hindi",
};

export const isReplyLanguage = (value: unknown): value is ReplyLanguage => REPLY_LANGUAGES.includes(value as ReplyLanguage);

/** Which set of the app's fixed lines ("The email has been sent.") goes with a choice. "-Latn": in English letters. */
export type LineLanguage = Language | "ml-Latn" | "hi-Latn";
const LINES: Record<ReplyLanguage, LineLanguage> = { en: "en-IN", ml: "ml-IN", hi: "hi-IN", "en-ml": "ml-Latn", "en-hi": "hi-Latn" };
export const replyScript = (reply: ReplyLanguage): LineLanguage => LINES[reply];

/** The voice for words in English letters that aren't English. Nothing for the other choices: the script says it all. */
export const latinVoice = (reply: ReplyLanguage): Language | undefined => (reply === "en-ml" ? "ml-IN" : reply === "en-hi" ? "hi-IN" : undefined);

const HOW: Record<ReplyLanguage, string> = {
  en: "in English",
  ml: "in Malayalam, written in Malayalam script",
  hi: "in Hindi, written in Devanagari script",
  "en-ml": "in Manglish: Malayalam written in English letters, the way people in Kerala type it on their phones, with the usual English words mixed in. Never use Malayalam script, even though the instructions above ask for a language's own script (like this: Ithaa ningalude details)",
  "en-hi": "in Hinglish: Hindi written in English letters, the way people type it on their phones, with the usual English words mixed in. Never use Devanagari, even though the instructions above ask for a language's own script (like this: Yeh rahi aapki details)",
};

const SHORT: Record<ReplyLanguage, string> = {
  en: "in English",
  ml: "in Malayalam, in Malayalam script",
  hi: "in Hindi, in Devanagari script",
  "en-ml": "in Manglish (Malayalam typed in English letters, no Malayalam script)",
  "en-hi": "in Hinglish (Hindi typed in English letters, no Devanagari)",
};

/** Put beside the latest question as well: a model tends to carry on in the language of its earlier answers. */
export const replyNote = (reply: ReplyLanguage): string =>
  `[Note from the app: Answer the owner ${SHORT[reply]}. That is for your answer only: write a PDF, an event or a task in the language of their own words below, and an email in English, unless they ask for another.]`;

/** What Nila is told about the choice. It goes after the fixed instructions and wins over what they say about language. */
export const replyInstruction = (reply: ReplyLanguage): string =>
  `The owner has chosen how you answer: ${HOW[reply]}. Answer them that way every time, whatever language they speak or write in and whatever language your earlier answers were in. Wherever the instructions above or a tool result say to use the owner's language, use this one. ` +
  `The choice covers only what you say to the owner. What you put into a tool or write for someone else (an email, a WhatsApp message, an event or task title, a sheet entry, a PDF) is still in the language the owner asked for or used, emails are still in English unless they ask otherwise, and a reminder's title still starts with "Reminder:". ` +
  `If a note from the app asks you to answer with the word NOTHING, write that word in English.`;
