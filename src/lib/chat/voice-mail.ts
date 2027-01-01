/** The fixed words of the email conversation: hearing "send it", and what is said about new and sent mail. Pure logic. */
import type { LineLanguage } from "@/lib/chat/reply-language";
import { scriptLanguage } from "@/lib/sarvam/languages";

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
  /\bshall i send\b|\bsay "?send it\b|\bsend it\?|അയ(ക്ക|യ്ക്ക)(ട്ട[െേ]|ണോ)|भेज(ूँ|ूं| ?दूँ| ?दूं)|(\bsend|സെൻഡ്|സെന്ഡ്)\s*(ചെയ്യ(ട്ട[െേ]|ണോ)|कर(ूँ|ूं| ?दूँ| ?दूं))/i.test(text.normalize("NFC")) ||
  // The same questions typed in English letters (Manglish and Hinglish).
  /\bayakk(att?[aey]+o?|ano+)\b|\bsend\s*chey+(aa?tt?[aey]+o?|a?no+)\b|\b(send\s*kar|bhej)\s*d(oo|u)n?\b|\bsend\s*karu+n?\b|\bbhej(u+n?|oo+n)\b/i.test(text);

/** The answer says it can't be done. */
export const refuses = (answer: string): boolean =>
  /\b(can't|cannot|can not|unable|not able)\b|കഴിയില്ല|കഴിയുന്നില്ല|സാധിക്കില്ല|പറ്റില്ല|नहीं (कर )?सक|\bkazhiy?(illa|unnilla)\b|\bpatt(illa|unnilla)\b|\bsaa?dhikk?(illa|unnilla)\b|\bnahin?\s+(kar\s+)?sak(t[aie])?\b/i.test(
    answer.normalize("NFC").replace(/’/g, "'")
  );
/** The owner wants something to go to somebody. */
export const wantsSent = (question: string): boolean => /@|\b(send|share|attach|forward)\b|അയക്ക|അയയ്ക്ക|അയച്ച|ഷെയർ|അറ്റാച്ച|भेज/i.test(question.normalize("NFC"));
/** The owner asked for a PDF (to be made, not to be sent) and the answer claims to have made one, or says it can't be done. */
export const owesPdf = (question: string, answer: string): boolean =>
  /pdf|പി\s?ഡി\s?എഫ്|पी\s?डी\s?एफ/i.test(question) &&
  !wantsSent(question) &&
  (refuses(answer) || /\b(ready|made|created|generated|prepared)\b|\b(create|generate|prepare|make)\s*(ചെയ്[\u200C\u200D]?ത|कर (दिया|दी)|chey+th|kar\s*di)|തയ്യാറാ|ഉണ്ടാക്കി|ജനറേറ്റ്|तैयार|बना दी|\bundaa?kk?i|\bthayyaa?r|\btaiyaa?r|\bbanaa?\s*di/i.test(answer.normalize("NFC")));

/** A Google Meet or a video call, in English, Malayalam or Hindi (and the latter two typed in English letters). */
const MEET_WORDS =
  /google\s?meet|\bg[\s-]?meet\b|\bmeet\s?(link|call|invite|invitation)\b|video\s?(call|meeting|conference)|meeting\s?link|ഗൂഗിൾ\s?മീറ്റ്|മീറ്റ്\s?ലിങ്ക്|വീഡിയോ\s?(കോൾ|കോള്‍|മീറ്റിംഗ്)|गूगल\s?मीट|मीट\s?लिंक|वीडियो\s?(कॉल|मीटिंग)/i;
/** Asking for one to be made. */
const MAKE_WORDS =
  /\b(create|make|generate|add|set\s?up|setup|schedule|arrange|book|start|organi[sz]e|fix|need|want|give|new|put|plan|venam|undakk\w*|bana\w*|chahiye)\b|ഉണ്ടാക്ക|ക്രിയേറ്റ്|ഷെഡ്യൂൾ|ചേർക്ക|സെറ്റ്|വേണം|बना|शेड्यूल|जोड़|लगा|चाहिए/i;
/** Saying not to: "no meet link", "without a video call", "don't add a google meet". */
const NO_MEET =
  /\b(no|without|skip)\b(\W+\w+){0,2}\W+(google\s?meet|g\s?meet|meet\s?(link|call)|video\s?(call|meeting|link)|meeting\s?link)|\b(don[’']?t|do not|no need to|no need for)\b(\W+(create|make|add|generate|need|want|have))?(\W+\w+){0,2}\W+(google\s?meet|g\s?meet|meet\s?(link|call)|video\s?(call|meeting|link)|meeting\s?link)|(മീറ്റ്|കോൾ|ലിങ്ക്)[^.?!]{0,12}വേണ്ട|(मीट|लिंक|कॉल)[^.?!।]{0,14}(नहीं|मत)/i;
/** The answer says it has been made, or that it is about to be. */
const MEET_MADE =
  /\b(created|generated|made|scheduled|added|booked|arranged|ready|done)\b|\b(i[’']ve|i have|has been|is|all)\s+set(\s|-)?up\b|\b(i[’']ll|i will|let me)\s+(create|set\s?up|make|schedule|add|generate|book|arrange)\b|\b(create|add|generate|schedule|book|set)\s*(ചെയ്[\u200C\u200D]?ത|कर (दिया|दी)|chey+th|kar\s*di|ho\s*g[ay])|ഉണ്ടാക്കി|തയ്യാറാ|ചേർത്തു|ക്രിയേറ്റ് ചെയ്ത|ഷെഡ്യൂൾ ചെയ്ത|बना (दी|दिया)|तैयार|जोड़ दिया|शेड्यूल कर दिया|\bundaa?kk?i|\bthayyaa?r|\btaiyaa?r|\bbanaa?\s*di|\bcherth|\bjod\s*di/i;

const meetCodes = (text: string): string[] => [...text.matchAll(/meet\.google\.com\/([\w-]+)/gi)].map((m) => m[1].toLowerCase());

/** The words are about a Google Meet that is wanted (not one ruled out, and no link of their own given). */
export const mentionsMeet = (text: string): boolean => {
  const said = text.normalize("NFC");
  return MEET_WORDS.test(said) && !NO_MEET.test(said) && meetCodes(said).length === 0;
};
export const ruledOutMeet = (text: string): boolean => NO_MEET.test(text.normalize("NFC"));
/** The owner asked for a Meet to be made. */
export const asksForMeet = (text: string): boolean => mentionsMeet(text) && MAKE_WORDS.test(text.normalize("NFC"));

/**
 * After a request for a Meet: the answer claims one was made (or says it can't, or makes a link up) with no card to
 * show for it. `history` is what was said before, `looked` what the tools returned this time: a link found there is real.
 */
/** A Meet link in the answer that came from nowhere. */
export function madeUpMeet(answer: string, history: string): boolean {
  const known = new Set(meetCodes(history));
  return meetCodes(answer).some((code) => !known.has(code));
}

export function owesMeet(answer: string, history: string, looked: string): boolean {
  const said = answer.normalize("NFC");
  if (meetCodes(looked).length) return false;
  return madeUpMeet(said, history) || refuses(said) || MEET_MADE.test(said);
}

const MEET_NOTES: Record<LineLanguage, { fake: string; card: string; none: (fake: string) => string }> = {
  "en-IN": {
    fake: "The link written above isn't real. ",
    card: "The Google Meet link is only made when you press Confirm below.",
    none: (fake) => `${fake}Sorry, the Google Meet link didn't get made this time. Could you ask me once more?`,
  },
  "ml-IN": {
    fake: "മുകളിൽ എഴുതിയ ലിങ്ക് യഥാർത്ഥമല്ല. ",
    card: "താഴെയുള്ള Confirm അമർത്തുമ്പോഴാണ് Google Meet ലിങ്ക് ഉണ്ടാകുന്നത്.",
    none: (fake) => `ക്ഷമിക്കണം, ${fake}Google Meet ലിങ്ക് ഇപ്പോൾ ഉണ്ടാക്കാൻ കഴിഞ്ഞില്ല. ഒരിക്കൽ കൂടി ചോദിക്കാമോ?`,
  },
  "hi-IN": {
    fake: "ऊपर लिखा लिंक असली नहीं है। ",
    card: "नीचे Confirm दबाने पर ही Google Meet लिंक बनेगा।",
    none: (fake) => `माफ़ कीजिए, ${fake}इस बार Google Meet लिंक नहीं बन पाया। क्या आप एक बार फिर कहेंगे?`,
  },
  "ml-Latn": {
    fake: "Mukalil ezhuthiya link yathaartham alla. ",
    card: "Thaazheyulla Confirm amarthumbozhaanu Google Meet link undaakunnathu.",
    none: (fake) => `Kshamikkanam, ${fake}Google Meet link ippol undaakkan kazhinjilla. Orikkal koodi chodikkaamo?`,
  },
  "hi-Latn": {
    fake: "Upar likha link asli nahi hai. ",
    card: "Neeche Confirm dabane par hi Google Meet link banega.",
    none: (fake) => `Maaf kijiye, ${fake}is baar Google Meet link nahi ban paaya. Kya aap ek baar phir kahenge?`,
  },
};

/**
 * Said after an answer that spoke of a Meet link there isn't. `card`: a card to make it is on the screen now.
 * `madeUp`: the answer wrote an address, which must not be passed on.
 */
export function meetNote(said: string, card: boolean, madeUp: boolean, language: LineLanguage = scriptLanguage(said)): string {
  const note = MEET_NOTES[language];
  const fake = madeUp ? note.fake : "";
  return card ? `${fake}${note.card}` : note.none(fake);
}

const NOT_READY: Record<"email" | "pdf", Record<LineLanguage, string>> = {
  email: {
    "en-IN": "Sorry, that email isn't ready after all, and nothing was sent. Could you tell me once more?",
    "ml-IN": "ക്ഷമിക്കണം, ഈ മെയിൽ ഇപ്പോൾ തയ്യാറായിട്ടില്ല, ഒന്നും അയച്ചിട്ടില്ല. ഒരിക്കൽ കൂടി പറയാമോ?",
    "hi-IN": "माफ़ कीजिए, ईमेल अभी तैयार नहीं हुआ है और कुछ भी भेजा नहीं गया है। क्या आप एक बार फिर बताएँगे?",
    "ml-Latn": "Kshamikkanam, ee mail ippol thayyaaraayittilla, onnum ayachittilla. Orikkal koodi parayaamo?",
    "hi-Latn": "Maaf kijiye, email abhi tayyar nahi hua hai aur kuch bhi bheja nahi gaya hai. Kya aap ek baar phir batayenge?",
  },
  pdf: {
    "en-IN": "Sorry, the PDF didn't get made this time. Could you ask me once more?",
    "ml-IN": "ക്ഷമിക്കണം, PDF ഇപ്പോൾ ഉണ്ടാക്കാൻ കഴിഞ്ഞില്ല. ഒരിക്കൽ കൂടി ചോദിക്കാമോ?",
    "hi-IN": "माफ़ कीजिए, इस बार PDF नहीं बन पाया। क्या आप एक बार फिर कहेंगे?",
    "ml-Latn": "Kshamikkanam, PDF ippol undaakkan kazhinjilla. Orikkal koodi chodikkaamo?",
    "hi-Latn": "Maaf kijiye, is baar PDF nahi ban paaya. Kya aap ek baar phir kahenge?",
  },
};
export const notReadyLine = (said: string, what: "email" | "pdf" = "email", language: LineLanguage = scriptLanguage(said)): string => NOT_READY[what][language];

/** The app's own words when an answer can't be finished as usual. */
export const UNFINISHED: Record<"refused" | "cutShort" | "tooManySteps", Record<LineLanguage, string>> = {
  refused: {
    "en-IN": "I can't help with that one.",
    "ml-IN": "ഇതിൽ എനിക്ക് സഹായിക്കാൻ കഴിയില്ല.",
    "hi-IN": "इसमें मदद करना मुमकिन नहीं है।",
    "ml-Latn": "Ithil enikku sahaayikkan kazhiyilla.",
    "hi-Latn": "Ismein madad karna mumkin nahi hai.",
  },
  cutShort: {
    "en-IN": "(That answer got cut short. Try asking for a smaller piece.)",
    "ml-IN": "(ഉത്തരം മുഴുവനായില്ല. ചെറിയ ഭാഗങ്ങളായി ചോദിച്ചുനോക്കൂ.)",
    "hi-IN": "(जवाब बीच में ही कट गया। थोड़ा-थोड़ा करके पूछकर देखिए।)",
    "ml-Latn": "(Utharam muzhuvanaayilla. Cheriya bhaagangalaayi chodichu nokkoo.)",
    "hi-Latn": "(Jawab beech mein hi kat gaya. Thoda-thoda karke poochhkar dekhiye.)",
  },
  tooManySteps: {
    "en-IN": "I stopped here because that was taking too many steps. Ask me again, more simply, and I'll pick it up.",
    "ml-IN": "ഒരുപാട് ഘട്ടങ്ങൾ വേണ്ടിവന്നതുകൊണ്ട് ഇവിടെ നിർത്തി. കുറച്ചുകൂടി ലളിതമായി വീണ്ടും ചോദിക്കാമോ?",
    "hi-IN": "इसमें बहुत ज़्यादा स्टेप लग रहे थे, इसलिए यहीं रोक दिया गया है। थोड़ा आसान करके फिर पूछिए।",
    "ml-Latn": "Orupaadu steps vendivannathukondu ivide nirthi. Kurachu koodi lalithamaayi veendum chodikkaamo?",
    "hi-Latn": "Ismein bahut zyada steps lag rahe the, isliye yahin rok diya gaya hai. Thoda aasaan karke phir poochhiye.",
  },
};

/** A sender picks their own display name, so it is kept to one short line. */
const tidy = (name: string) => name.replace(/[\s\u200b-\u200f\u202a-\u202e]+/g, " ").trim().slice(0, 60);

const NEW_MAIL: Record<LineLanguage, (count: number, names: string) => string> = {
  "en-IN": (n, names) => (n === 1 ? `You have a new email. It's from ${names}. Shall I read it?` : `You have ${n} new emails. They're from ${names}. Shall I read them?`),
  "ml-IN": (n, names) => (n === 1 ? `പുതിയ ഒരു മെയിൽ വന്നിട്ടുണ്ട്. അയച്ചത്: ${names}. ഞാൻ വായിക്കട്ടെ?` : `പുതിയ ${n} മെയിലുകൾ വന്നിട്ടുണ്ട്. അയച്ചത്: ${names}. ഞാൻ വായിക്കട്ടെ?`),
  "hi-IN": (n, names) => (n === 1 ? `एक नया ईमेल आया है। भेजने वाले: ${names}। पढ़कर सुनाऊँ?` : `${n} नए ईमेल आए हैं। भेजने वाले: ${names}। पढ़कर सुनाऊँ?`),
  "ml-Latn": (n, names) => (n === 1 ? `Puthiya oru mail vannittundu. Ayachathu: ${names}. Njan vaayikkatte?` : `Puthiya ${n} mailukal vannittundu. Ayachathu: ${names}. Njan vaayikkatte?`),
  "hi-Latn": (n, names) => (n === 1 ? `Ek naya email aaya hai. Bhejne wale: ${names}. Padhkar sunaaun?` : `${n} naye email aaye hain. Bhejne wale: ${names}. Padhkar sunaaun?`),
};

export function newMailLine(from: string[], language: LineLanguage): string {
  const names = [...new Set(from.map(tidy).filter(Boolean))].slice(0, 5).join(", ");
  return NEW_MAIL[language](from.length, names);
}

const SENT: Record<LineLanguage, { ok: string; unsure: string }> = {
  "en-IN": { ok: "The email has been sent.", unsure: "I couldn't confirm that the email was sent. Look in Sent in your Gmail before trying again." },
  "ml-IN": { ok: "മെയിൽ അയച്ചു.", unsure: "മെയിൽ അയച്ചു എന്ന് ഉറപ്പിക്കാൻ കഴിഞ്ഞില്ല. വീണ്ടും അയക്കുന്നതിന് മുമ്പ് Gmail-ലെ Sent ഒന്ന് നോക്കൂ." },
  "hi-IN": { ok: "ईमेल भेज दिया गया है।", unsure: "ईमेल गया या नहीं, यह पक्का नहीं हो पाया। दोबारा भेजने से पहले Gmail में Sent देख लीजिए।" },
  "ml-Latn": { ok: "Mail ayachu.", unsure: "Mail ayacho ennu urappikkan kazhinjilla. Veendum ayakkunnathinu mumbu Gmail-ile Sent onnu nokkoo." },
  "hi-Latn": { ok: "Email bhej diya gaya hai.", unsure: "Email gaya ya nahi, yeh pakka nahi ho paaya. Dobara bhejne se pehle Gmail mein Sent dekh lijiye." },
};

export function sentLine(ok: boolean, language: LineLanguage): string {
  return ok ? SENT[language].ok : SENT[language].unsure;
}
