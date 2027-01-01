// The language Nila answers in: the five choices, Malayalam until changed, and the app's own lines that follow it.
// Everything outside the app is a stand-in: nothing here touches the network.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { say, scriptedModel } from "./support/fake-anthropic.mjs";
import { buildServer } from "../src/lib/mcp-server.ts";
import { openToolbox } from "../src/lib/chat/toolbox.ts";
import { runChat } from "../src/lib/chat/run.ts";
import { systemBlocks } from "../src/lib/chat/prompt.ts";
import { DEFAULT_REPLY_LANGUAGE, REPLY_LANGUAGES, REPLY_LANGUAGE_NAMES, isReplyLanguage, latinVoice, replyNote, replyScript } from "../src/lib/chat/reply-language.ts";
import { UNFINISHED, asksToSend, meetNote, newMailLine, notReadyLine, owesMeet, owesPdf, sentLine } from "../src/lib/chat/voice-mail.ts";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";
import { speak } from "../src/lib/sarvam/speech.ts";

const NOW = new Date("2026-12-14T09:00:00+05:30");
const MALAYALAM = /[\u0D00-\u0D7F]/;
const HINDI = /[\u0900-\u097F]/;

const boxes = [];
const open = async () => {
  const box = await openToolbox(buildServer({ chat: true }));
  boxes.push(box);
  return box;
};
after(async () => Promise.all(boxes.map((b) => b.close())));
beforeEach(() => setStoreForTests(createMemoryStore()));

async function ask(turns, { question = "hi", context } = {}) {
  const script = scriptedModel(turns);
  const events = [];
  await runChat({ client: script.client, model: "claude-opus-5-5", toolbox: await open(), history: [{ role: "user", content: question }], secret: "s".repeat(40), emit: (e) => events.push(e), now: NOW, context });
  return { text: events.filter((e) => e.type === "text").map((e) => e.text).join(""), calls: script.calls };
}
const dynamic = (context) => systemBlocks(NOW, context)[1].text;

test("five choices, and Malayalam until the owner changes it", () => {
  assert.deepEqual([...REPLY_LANGUAGES], ["en", "ml", "hi", "en-ml", "en-hi"]);
  assert.equal(DEFAULT_REPLY_LANGUAGE, "ml");
  for (const code of REPLY_LANGUAGES) assert.ok(REPLY_LANGUAGE_NAMES[code], code);
  for (const junk of [undefined, null, "", "fr", "ML", "ml-IN", "__proto__", 1, ["ml"]]) assert.equal(isReplyLanguage(junk), false, String(junk));
  assert.deepEqual(REPLY_LANGUAGES.map(replyScript), ["en-IN", "ml-IN", "hi-IN", "ml-Latn", "hi-Latn"]);
  assert.deepEqual(REPLY_LANGUAGES.map(latinVoice), [undefined, undefined, undefined, "ml-IN", "hi-IN"]);
});

test("each choice is put to Nila, and it names no other Indian language", () => {
  const how = (reply) => dynamic({ reply }).split("\n")[1].split(". Answer them that way")[0];
  assert.match(how("en"), /in English$/);
  assert.match(how("ml"), /in Malayalam, written in Malayalam script$/);
  assert.match(how("hi"), /in Hindi, written in Devanagari script$/);
  assert.match(how("en-ml"), /Malayalam written in English letters.*Never use Malayalam script/);
  assert.match(how("en-hi"), /Hindi written in English letters.*Never use Devanagari/);
  assert.match(replyNote("en-ml"), /English letters, no Malayalam script/);
  for (const reply of ["en", "ml", "en-ml"]) assert.doesNotMatch(dynamic({ reply }), /Hindi|Devanagari/, reply);
  for (const reply of ["en", "hi", "en-hi"]) assert.doesNotMatch(dynamic({ reply }), /Malayalam/, reply);
});

test("the choice wins over the app's language, and leaves the cached part and other people's words alone", () => {
  const chosen = dynamic({ reply: "ml", language: "hi-IN" });
  assert.doesNotMatch(chosen, /set the app to|हिन्दी/);
  assert.match(chosen, /whatever language they speak or write in/);
  assert.match(chosen, /emails are still in English unless they ask otherwise/);
  assert.match(chosen, /still starts with "Reminder:"/, "reminder notifications look for that word");
  assert.match(chosen, /NOTHING, write that word in English/, "the app reads that word");
  assert.equal(systemBlocks(NOW, { reply: "en-hi" })[0].text, systemBlocks(NOW)[0].text);
  // Without a choice (a page opened before this was added) things are as they were.
  assert.match(dynamic({ language: "hi-IN" }), /set the app to हिन्दी/);
  assert.doesNotMatch(dynamic({}), /The owner has chosen/);
});

test("the question goes to the model with the chosen language", async () => {
  const r = await ask([say("ശരി.")], { question: "what is on today?", context: { reply: "ml" } });
  assert.match(r.calls[0].params.system[1].text, /in Malayalam, written in Malayalam script/);
  assert.equal(r.calls[0].params.messages[0].content, `${replyNote("ml")}\nwhat is on today?`);
});

test("after a switch, the note sits by the latest question only, and the owner's words are still read as theirs", async () => {
  const script = scriptedModel([say("That is done."), say("NOTHING")]);
  const events = [];
  const history = [
    { role: "user", content: "hello" },
    { role: "assistant", content: "ഹലോ." },
    { role: "user", content: "[Note from the app: The owner pressed Not now.]\ncreate a google meet" },
  ];
  await runChat({ client: script.client, model: "claude-opus-5-5", toolbox: await open(), history, secret: "s".repeat(40), emit: (e) => events.push(e), now: NOW, context: { reply: "en" } });
  const sent = script.calls[0].params.messages;
  assert.equal(sent[0].content, "hello");
  assert.equal(sent[2].content, `${replyNote("en")}\n${history[2].content}`);
  assert.equal(history[2].content.startsWith("[Note from the app: The owner"), true, "the history itself is not changed");
  assert.equal(script.calls.length, 2, "the Meet they asked for is still noticed as owed");
});

test("without a choice nothing is added to the question", async () => {
  const r = await ask([say("ok")], { question: "what is on today?" });
  assert.equal(r.calls[0].params.messages[0].content, "what is on today?");
});

test("the app's own lines about mail, Meet links and PDFs come in Hindi too", () => {
  for (const line of [newMailLine(["Bank Manager"], "hi-IN"), newMailLine(["A", "B"], "hi-IN"), sentLine(true, "hi-IN"), sentLine(false, "hi-IN"), meetNote("ठीक है", true, false), meetNote("ठीक है", false, true), notReadyLine("ठीक है"), notReadyLine("ठीक है", "pdf")]) {
    assert.match(line, HINDI);
  }
  assert.match(newMailLine(["Bank Manager"], "hi-IN"), /Bank Manager/);
  // A language can be named outright, over the one the words are written in.
  assert.match(meetNote("Done.", false, false, "ml-IN"), MALAYALAM);
  assert.match(notReadyLine("Done.", "email", "hi-IN"), HINDI);
  assert.match(notReadyLine("Done.", "pdf"), /^Sorry, the PDF/);
});

test("the app's own lines follow the choice, even if the model wrote in another language", async () => {
  const refused = await ask([say("", "refusal")], { context: { reply: "ml" } });
  assert.equal(refused.text.trim(), UNFINISHED.refused["ml-IN"]);
  const cut = await ask([say("Here is the first part", "max_tokens")], { context: { reply: "en-hi" } });
  assert.ok(cut.text.endsWith(UNFINISHED.cutShort["hi-Latn"]));
  const unready = await ask([say("Shall I send it?"), say("Sorry.")], { question: "send an email to ravi@example.com", context: { reply: "ml" } });
  assert.ok(unready.text.endsWith(notReadyLine("", "email", "ml-IN")));
});

test("the app's own lines are in English letters too when that is the choice", () => {
  for (const lines of ["ml-Latn", "hi-Latn"]) {
    const said = [newMailLine(["Bank Manager"], lines), newMailLine(["A", "B"], lines), sentLine(true, lines), sentLine(false, lines), meetNote("", true, false, lines), meetNote("", false, true, lines), notReadyLine("", "email", lines), notReadyLine("", "pdf", lines), ...Object.values(UNFINISHED).map((u) => u[lines])];
    for (const line of said) {
      assert.match(line, /[a-z]/, line);
      assert.doesNotMatch(line, /[\u0900-\u097F\u0D00-\u0D7F]/, line);
    }
  }
  assert.equal(sentLine(true, "ml-Latn"), "Mail ayachu.");
  assert.equal(sentLine(true, "hi-Latn"), "Email bhej diya gaya hai.");
});

test("the Manglish and Hinglish ways of asking and claiming are caught", () => {
  for (const said of ["Ithu ayakkatte?", "Ee mail ayakkano?", "Njan ithu send cheyyatte?", "Kya main send kar doon?", "Ise bhej du?"]) assert.equal(asksToSend(said), true, said);
  for (const said of ["Mail ayachu.", "Main kal bhej dunga.", "Ravi-kku ethu mail aanu ayakkendathu?", "Please send the file by Monday."]) assert.equal(asksToSend(said), false, said);
  for (const said of ["Google Meet link create cheythittundu.", "Meeting add kar di hai."]) assert.ok(owesMeet(said, "", ""), said);
  for (const said of ["Enikku athu cheyyan kazhiyilla.", "Main yeh nahi kar sakti."]) assert.ok(owesMeet(said, "", ""), said);
  assert.ok(!owesMeet("Ethu samayathu venam?", "", ""), "asking something back is fine");
  assert.ok(owesPdf("PDF undakku", "PDF create cheythu."));
});

test("Manglish and Hinglish are read in the Indian language's voice", async () => {
  const asked = [];
  const fake = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push([body.target_language_code, body.speaker]);
    return new Response(JSON.stringify({ audios: ["eA=="] }));
  };
  await speak("Innu oru meeting undu.", "k", fake, "en-IN", "female", "ml-IN");
  await speak("Aaj ek meeting hai.", "k", fake, undefined, "female", "hi-IN");
  await speak("₹12,000.", "k", fake, "en-IN", "male", "ml-IN");
  await speak("ഇന്ന് ഒരു meeting.", "k", fake, "ml-IN", "male", "hi-IN");
  await speak("One meeting today.", "k", fake, "en-IN", "female");
  assert.deepEqual(asked, [["ml-IN", "pooja"], ["hi-IN", "priya"], ["ml-IN", undefined], ["ml-IN", undefined], ["en-IN", "ishita"]], "Malayalam script still decides for itself, and English stays English without the hint");
});

test("claims made in a mix of English and an Indian language are still caught", () => {
  for (const said of ["ഇത് അയക്കണോ?", "ഇത് send ചെയ്യട്ടെ?", "send ചെയ്യണോ?", "ഈ മെയിൽ സെൻഡ് ചെയ്യട്ടേ?", "क्या मैं इसे send कर दूँ?", "इसे send करूं?"]) assert.equal(asksToSend(said), true, said);
  assert.equal(asksToSend("മെയിൽ send ചെയ്തു."), false);
  for (const said of ["Google Meet link create ചെയ്തിട്ടുണ്ട്.", "मीटिंग add कर दी है।"]) assert.ok(owesMeet(said, "", ""), said);
  assert.ok(!owesMeet("ഏത് സമയത്ത് create ചെയ്യണം?", "", ""), "asking something back is fine");
  assert.ok(owesPdf("PDF ഉണ്ടാക്ക്", "PDF create ചെയ്തു."));
});
