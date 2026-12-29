/** The fixed words of the email conversation: hearing "send it", and what is said about new and sent mail. Pure logic. */
import { scriptLanguage, type Language } from "@/lib/sarvam/languages";

const words = (s: string) => new Set(s.split(/\s+/));

/** At least one of these must be there... */
const YES = words(
  "send yes yeah yep confirm അയക്കൂ അയയ്ക്കൂ അയക്കു അയക്ക് അയയ്ക്ക് അയച്ചോളൂ അയച്ചോളു അയച്ചേക്കൂ അയച്ചേക്ക് സെൻഡ് സെന്ഡ് അതെ അതേ യെസ് ayakku ayakkoo ayacholu ayacholoo athe भेजो भेजिए भेज हाँ हां"
);
/** ...and nothing outside these two lists, so "don't send", "send it tomorrow" or "send, but change the date" never count. */
const FILLER = words(
  "it them this that the email mail reply please ok okay now ഇത് അത് മെയിൽ ഇമെയിൽ ശരി ഓക്കെ ഓക്കേ പ്ലീസ് ചെയ്യൂ ചെയ്യ് ചെയ്തോളൂ ചെയ്തോളു ഇറ്റ് ദെം cheyyu cheytholu दो दीजिए जी इसे मेल ईमेल"
);

/** True only when the whole sentence is a plain "yes, send it". Anything else goes to the assistant instead. */
export function isSendIt(text: string): boolean {
  if (text.includes("?")) return false;
  const said = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u200b-\u200d]/g, "")
    .replace(/[.,!।]+/g, " ")
    .trim()
    .split(/\s+/);
  return said.length <= 8 && said.some((w) => YES.has(w)) && said.every((w) => YES.has(w) || FILLER.has(w));
}

/** True when an answer asks to send an email. If no email was shown with it, the assistant only thought it prepared one. */
export const asksToSend = (text: string): boolean =>
  /\bshall i send\b|\bsay "?send it\b|\bsend it\?|അയ(ക്ക|യ്ക്ക)ട്ട[െേ]|भेज(ूँ|ूं| ?दूँ| ?दूं)/i.test(text.normalize("NFC"));

/** The answer says it can't be done. */
export const refuses = (answer: string): boolean => /\b(can't|cannot|can not|unable|not able)\b|കഴിയില്ല|കഴിയുന്നില്ല|സാധിക്കില്ല|പറ്റില്ല|नहीं (कर )?सक/i.test(answer.normalize("NFC").replace(/’/g, "'"));
/** The owner wants something to go to somebody. */
export const wantsSent = (question: string): boolean => /@|\b(send|share|attach|forward)\b|അയക്ക|അയയ്ക്ക|അയച്ച|ഷെയർ|അറ്റാച്ച|भेज/i.test(question.normalize("NFC"));
/** The owner asked for a PDF (to be made, not to be sent) and the answer claims to have made one, or says it can't be done. */
export const owesPdf = (question: string, answer: string): boolean =>
  /pdf|പി\s?ഡി\s?എഫ്|पी\s?डी\s?एफ/i.test(question) &&
  !wantsSent(question) &&
  (refuses(answer) || /\b(ready|made|created|generated|prepared)\b|തയ്യാറാ|ഉണ്ടാക്കി|ജനറേറ്റ്|तैयार|बना दी/i.test(answer.normalize("NFC")));

export const notReadyLine = (said: string, what: "email" | "pdf" = "email"): string =>
  what === "pdf"
    ? scriptLanguage(said) === "ml-IN"
      ? "ക്ഷമിക്കണം, PDF ഇപ്പോൾ ഉണ്ടാക്കാൻ കഴിഞ്ഞില്ല. ഒരിക്കൽ കൂടി ചോദിക്കാമോ?"
      : "Sorry, the PDF didn't get made this time. Could you ask me once more?"
    : scriptLanguage(said) === "ml-IN"
    ? "ക്ഷമിക്കണം, ഈ മെയിൽ ഇപ്പോൾ തയ്യാറായിട്ടില്ല, ഒന്നും അയച്ചിട്ടില്ല. ഒരിക്കൽ കൂടി പറയാമോ?"
    : "Sorry, that email isn't ready after all, and nothing was sent. Could you tell me once more?";

/** A sender picks their own display name, so it is kept to one short line. */
const tidy = (name: string) => name.replace(/[\s\u200b-\u200f\u202a-\u202e]+/g, " ").trim().slice(0, 60);

export function newMailLine(from: string[], language: Language): string {
  const names = [...new Set(from.map(tidy).filter(Boolean))].slice(0, 5).join(", ");
  if (language === "ml-IN") {
    return from.length === 1
      ? `പുതിയ ഒരു മെയിൽ വന്നിട്ടുണ്ട്. അയച്ചത്: ${names}. ഞാൻ വായിക്കട്ടെ?`
      : `പുതിയ ${from.length} മെയിലുകൾ വന്നിട്ടുണ്ട്. അയച്ചത്: ${names}. ഞാൻ വായിക്കട്ടെ?`;
  }
  return from.length === 1 ? `You have a new email. It's from ${names}. Shall I read it?` : `You have ${from.length} new emails. They're from ${names}. Shall I read them?`;
}

export function sentLine(ok: boolean, language: Language): string {
  if (language === "ml-IN") {
    return ok ? "മെയിൽ അയച്ചു." : "മെയിൽ അയച്ചു എന്ന് ഉറപ്പിക്കാൻ കഴിഞ്ഞില്ല. വീണ്ടും അയക്കുന്നതിന് മുമ്പ് Gmail-ലെ Sent ഒന്ന് നോക്കൂ.";
  }
  return ok ? "The email has been sent." : "I couldn't confirm that the email was sent. Look in Sent in your Gmail before trying again.";
}
