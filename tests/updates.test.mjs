// Indian speech, Google Meet links, sending to WhatsApp, reminder notifications and the woman's voice.
// Everything outside the app is a stand-in: nothing here touches the network.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { EVENT, makeFakeCalendar } from "./support/fake-calendar.mjs";
import { say, scriptedModel, useTools as calls } from "./support/fake-anthropic.mjs"; // renamed: "use..." reads as a React hook to the linter
import { buildServer } from "../src/lib/mcp-server.ts";
import { openToolbox } from "../src/lib/chat/toolbox.ts";
import { runChat } from "../src/lib/chat/run.ts";
import { confirmCall } from "../src/lib/chat/confirm.ts";
import { NotShowable, createCallToken, describeCall, readCallToken } from "../src/lib/chat/pending.ts";
import { toldHistory } from "../src/lib/chat/told.ts";
import { asksForMeet, mentionsMeet, owesMeet } from "../src/lib/chat/voice-mail.ts";
import { systemBlocks } from "../src/lib/chat/prompt.ts";
import { addMeetLink, createCalendarEvent } from "../src/lib/calendar.ts"; // the real one: a relative import is not stubbed
import { keyterms, listen, MAX_KEYTERMS } from "../src/lib/sarvam/listen.ts";
import { clientNames, forgetClientNames } from "../src/lib/sarvam/names.ts";
import { speak } from "../src/lib/sarvam/speech.ts";
import { buildReminders } from "../src/lib/reminders.ts";
import { addDevice, runPush } from "../src/lib/push.ts";
import { MAX_LINK_CHARS, fitsInLink, meetInvite, whatsappUrl } from "../src/lib/whatsapp.ts";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";
import { compatClient } from "../src/lib/ai/compat.ts";

const SECRET = "s".repeat(40);
const NOW = Date.parse("2026-12-14T09:00:00+05:30");
const MEET = "https://meet.google.com/abc-defg-hij";
const at = (hhmm, day = "14") => new Date(`2026-12-${day}T${hhmm}:00+05:30`);

const boxes = [];
const open = async (options = { chat: true }) => {
  const box = await openToolbox(buildServer(options));
  boxes.push(box);
  return box;
};
after(async () => Promise.all(boxes.map((b) => b.close())));

let store;
beforeEach(() => {
  store = { ...createMemoryStore(), kind: "upstash" };
  setStoreForTests(store);
  Object.assign(process.env, { SESSION_SECRET: SECRET, ALLOWED_EMAILS: "owner@example.com", QSTASH_TOKEN: "q", GOOGLE_REDIRECT_URI: "https://app.example/api/auth/google/callback" });
  globalThis.__domainWrites = [];
  for (const k of ["__fakeCalendar", "__events", "__trackerDown"]) delete globalThis[k];
  forgetClientNames();
});

async function ask(turns, { history = "hi", toolbox } = {}) {
  const script = scriptedModel(turns);
  const events = [];
  await runChat({
    client: script.client,
    model: "claude-opus-5-5",
    toolbox: toolbox ?? (await open()),
    history: typeof history === "string" ? [{ role: "user", content: history }] : history,
    secret: SECRET,
    emit: (e) => events.push(e),
    now: new Date(NOW),
  });
  const text = events.filter((e) => e.type === "text").map((e) => e.text).join("");
  return { events, text, calls: script.calls, cards: events.filter((e) => e.type === "pending") };
}
const signed = (card) => readCallToken(card.token, SECRET, Date.now()).args;
const meetLine = (card) => card.lines.find((l) => l.label === "Google Meet link")?.value;
const when = { start_iso: "2026-12-15T15:00:00", end_iso: "2026-12-15T15:30:00" };

// ---------------------------------------------------------------- Indian speech

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const audio = () => new TextEncoder().encode("sound").buffer;

test("a recording is read as Indian mixed speech, and told the words to listen for", async () => {
  let form;
  const words = await listen(audio(), "audio/webm", "k", async (_url, init) => ((form = init.body), reply({ transcript: "Acme invoice അയക്കൂ" })), ["Acme", "Ravi Nair"]);
  assert.equal(words, "Acme invoice അയക്കൂ");
  assert.equal(form.get("mode"), "codemix");
  assert.equal(form.get("language_code"), null, "the language is left for Sarvam to hear");
  const terms = JSON.parse(form.get("keyterms"));
  assert.ok(["Google Meet", "WhatsApp", "Acme", "Ravi Nair"].every((t) => terms.includes(t)), terms.join());
});

test("the words to listen for stay inside Sarvam's limits", () => {
  const many = keyterms(["acme", "Acme", "  ", "x".repeat(65), ...Array.from({ length: 100 }, (_, i) => `Client ${i}`)]);
  assert.equal(many.length, MAX_KEYTERMS);
  assert.equal(many.filter((t) => t.toLowerCase() === "acme").length, 1, "no name twice");
  assert.ok(many.every((t) => t && t.length <= 64));
});

test("if Sarvam won't take the extras, the recording is still written down; a bad key is not retried", async () => {
  const sent = [];
  const words = await listen(audio(), "audio/webm", "k", async (_url, init) => {
    sent.push([...init.body.keys()]);
    return sent.length === 1 ? reply({ error: "no such field" }, 400) : reply({ transcript: "hello" });
  });
  assert.equal(words, "hello");
  assert.deepEqual(sent, [["file", "model", "mode", "keyterms"], ["file", "model"]]);

  let tries = 0;
  await assert.rejects(listen(audio(), "audio/webm", "k", async () => (tries++, reply({}, 401))), /API key/);
  assert.equal(tries, 1);
});

test("the clients' names come from the tracker", async () => {
  assert.deepEqual(await clientNames(), ["Acme"]);
});

// ---------------------------------------------------------------- the woman's voice

const voices = async (text, voice, hint, refuse) => {
  const sent = [];
  await speak(
    text,
    "k",
    async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      return refuse && body.enable_preprocessing ? reply({}, 400) : reply({ audios: ["c291bmQ="] });
    },
    hint,
    voice
  );
  return sent;
};

test("a woman's voice is named for each language; the man's stays as it was", async () => {
  for (const [text, speaker] of [["Two meetings today", "ishita"], ["ഇന്ന് രണ്ട് meetings ഉണ്ട്", "pooja"], ["आज दो meetings हैं", "priya"]]) {
    assert.equal((await voices(text, "female"))[0].speaker, speaker, text);
    assert.equal("speaker" in (await voices(text, "male"))[0], false);
    assert.equal("speaker" in (await voices(text))[0], false, "male unless asked");
  }
  assert.equal((await voices("₹12,000.", "female", "ml-IN"))[0].speaker, "pooja", "the answer's language, not the figure's");
});

test("numbers and dates are asked to be read naturally, with a plain request if that is refused", async () => {
  assert.equal((await voices("Hello", "male"))[0].enable_preprocessing, true);
  const sent = await voices("Hello", "female", undefined, true);
  assert.deepEqual(sent.map((b) => [b.speaker, b.enable_preprocessing]), [["ishita", true], ["ishita", undefined]]);
});

test("the assistant is told when a woman's voice reads its answers", () => {
  assert.match(systemBlocks(new Date(NOW), { voice: "female" })[1].text, /woman's voice/);
  assert.doesNotMatch(systemBlocks(new Date(NOW), { voice: "male" })[1].text, /woman's voice/);
  assert.equal(systemBlocks(new Date(NOW), { voice: "female" })[0].text, systemBlocks(new Date(NOW))[0].text, "the cached part is the same");
  // With a language named here, Gemini answered English questions in that language.
  assert.doesNotMatch(systemBlocks(new Date(NOW), { voice: "female" })[1].text, /Hindi|Malayalam/);
});

test("a time that Gemini split at its last colon is put back together", async () => {
  const sent = '{"title":"Review","add_meet_link":true,"start_iso:2027-01-02T15:00":0,"end_iso:2027-01-02T15:30:00+05":30}';
  const answer = { choices: [{ message: { tool_calls: [{ id: "c1", function: { name: "create_calendar_event", arguments: sent } }] }, finish_reason: "tool_calls" }] };
  const client = compatClient("gemini", "k", async () => new Response(JSON.stringify(answer), { status: 200 }));
  const reply = await client.messages.create({ model: "gemini-3.5-flash-lite", max_tokens: 100, messages: [{ role: "user", content: "hi" }] });
  assert.deepEqual(reply.content[0].input, { title: "Review", add_meet_link: true, start_iso: "2027-01-02T15:00:00", end_iso: "2027-01-02T15:30:00+05:30" });
});

// ---------------------------------------------------------------- Google Meet

test("a Meet that Google is still making is waited for, and a failure to look again never loses the event", async () => {
  const pending = { conferenceData: { createRequest: { status: { statusCode: "pending" } } } };
  let looks = 0;
  globalThis.__fakeCalendar = {
    events: {
      insert: async () => ({ data: { id: "n1", summary: "Review", ...pending } }),
      get: async () => ({ data: ++looks < 2 ? { id: "n1", summary: "Review", ...pending } : { id: "n1", summary: "Review", hangoutLink: MEET } }),
    },
  };
  assert.equal((await createCalendarEvent({ title: "Review", ...when, add_meet_link: true })).meet_link, MEET);
  assert.equal(looks, 2);

  globalThis.__fakeCalendar.events.get = async () => Promise.reject(new Error("network"));
  const saved = await createCalendarEvent({ title: "Review", ...when, add_meet_link: true });
  assert.deepEqual([saved.id, saved.meet_link], ["n1", ""]);
});

test("an event already on the calendar can be given a Meet link, without emailing guests", async () => {
  const cal = (globalThis.__fakeCalendar = makeFakeCalendar([EVENT(), EVENT({ id: "evt2", hangoutLink: MEET }), EVENT({ id: "gone", status: "cancelled" })]));
  await addMeetLink("evt1");
  const [patch] = cal.callsTo("events.patch");
  assert.equal(patch.args.conferenceDataVersion, 1);
  assert.equal(patch.args.sendUpdates, "none");
  assert.deepEqual(Object.keys(patch.args.requestBody), ["conferenceData"], "nothing else about the event is touched");
  assert.equal(patch.args.requestBody.conferenceData.createRequest.conferenceSolutionKey.type, "hangoutsMeet");

  assert.equal((await addMeetLink("evt2")).meet_link, MEET, "it keeps the one it has");
  await assert.rejects(addMeetLink("gone"), /deleted/);
  assert.equal(cal.callsTo("events.patch").length, 1);
});

test("adding a link to an event is the chat's alone, and waits for the owner there", async () => {
  assert.equal((await open()).isReadOnly("add_meet_link"), false);
  for (const options of [{}, { readOnly: true }, { readOnly: true, chat: true }]) assert.equal((await open(options)).has("add_meet_link"), false, JSON.stringify(options));
});

test("the card for it names the event, and there is no card when a link is already there", async () => {
  globalThis.__fakeCalendar = makeFakeCalendar([EVENT(), EVENT({ id: "evt2", hangoutLink: MEET })]);
  const card = await describeCall("add_meet_link", { event_id: "evt1" });
  assert.equal(card.title, "Add a Google Meet link");
  assert.deepEqual(card.lines, [
    { label: "Event", value: "Team standup" },
    { label: "When", value: "Mon 14 Dec · 10:00 – 10:30 AM" },
    { label: "Google Meet link", value: "Yes" },
  ]);
  await assert.rejects(describeCall("add_meet_link", { event_id: "evt2" }), (e) => e instanceof NotShowable && e.message.includes(MEET));

  const r = await ask([calls([["add_meet_link", { event_id: "evt1" }]]), say("Press Confirm.")], { history: "add a meet link to my standup" });
  assert.equal(r.cards.length, 1);
  assert.deepEqual(globalThis.__domainWrites, [], "nothing changes without Confirm");
});

test("the Meet option is put on when asked for, even if the assistant left it off or wrote it as text", async () => {
  for (const given of [{}, { add_meet_link: "true" }, { add_meet_link: null }]) {
    const r = await ask([calls([["create_calendar_event", { title: "Call with Asha", ...when, ...given }]]), say("Waiting.")], {
      history: "set up a google meet with Asha tomorrow at 3",
    });
    assert.equal(meetLine(r.cards[0]), "Yes", JSON.stringify(given));
    assert.equal(signed(r.cards[0]).add_meet_link, true);
  }
});

test("…and not when it wasn't asked for, was ruled out, or it is a reminder", async () => {
  for (const [history, title] of [
    ["put lunch on my calendar", "Lunch"],
    ["meeting with Asha at 3, no google meet", "Asha"],
    ["add a meeting at 3 without a video call", "Asha"],
    [`add the call at 3, the link is ${MEET}`, "Asha"],
    ["remind me about the google meet at 3", "Reminder: google meet"],
  ]) {
    const r = await ask([calls([["create_calendar_event", { title, ...when }]]), say("Waiting.")], { history });
    assert.equal(meetLine(r.cards[0]), undefined, history);
    assert.equal("add_meet_link" in signed(r.cards[0]), false, history);
  }
});

test("an answer to the assistant's question still counts as the same request", async () => {
  const history = [
    { role: "user", content: "create a google meet with Asha" },
    { role: "assistant", content: "What time?" },
    { role: "user", content: "tomorrow at 3" },
  ];
  const r = await ask([calls([["create_calendar_event", { title: "Asha", ...when }]]), say("Waiting.")], { history });
  assert.equal(meetLine(r.cards[0]), "Yes");
});

test("saying a Meet was made without making one is caught: the card appears, and the truth is said", async () => {
  const r = await ask(
    [say(`I've created your Google Meet: https://meet.google.com/made-up-link`), calls([["create_calendar_event", { title: "Google Meet", ...when }]]), say("unused")],
    { history: "create a google meet link" }
  );
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[1].params.messages.at(-1).content, /No Google Meet link is being made/);
  assert.equal(meetLine(r.cards[0]), "Yes");
  assert.match(r.text, /link written above isn't real. The Google Meet link is only made when you press Confirm/);
});

test("if nothing can be done the owner is told, and a question back is left alone", async () => {
  const sorry = await ask([say("Your Meet link is ready!"), say("Here it is.")], { history: "create a google meet" });
  assert.match(sorry.text, /didn't get made/);
  assert.doesNotMatch(sorry.text, /isn't real/);
  const fake = await ask([say("Here: https://meet.google.com/made-up-link"), say("NOTHING")], { history: "create a google meet" });
  assert.match(fake.text, /link written above isn't real/);

  const asked = await ask([say("Who is it with?")], { history: "create a google meet" });
  assert.equal(asked.calls.length, 1);

  const nothing = await ask([say("That is done."), say("NOTHING")], { history: "create a google meet" });
  assert.equal(nothing.text, "That is done.");
});

test("no second guessing for a link that was looked up, or outside the chat", async () => {
  globalThis.__events = [{ id: "e1", title: "Standup", start: "2026-12-14T10:00:00+05:30", end: "", link: "", meet_link: MEET }];
  const looked = await ask([calls([["get_today_schedule", {}]]), say(`Your standup link is ready: ${MEET}`)], { history: "I need the google meet link" });
  assert.equal(looked.calls.length, 2);

  const plain = await ask([say("Your Meet link is ready!")], { history: "create a google meet", toolbox: await open({}) });
  assert.equal(plain.calls.length, 1);
});

test("what counts as asking for a Meet, in the ways people here say it", () => {
  for (const yes of [
    "create a google meet link",
    "Schedule a video call with Ravi at 5",
    "fix a Google Meet tomorrow",
    "I need a meeting link",
    "gmeet create cheyyu",
    "google meet link venam",
    "ഒരു ഗൂഗിൾ മീറ്റ് ഉണ്ടാക്കൂ",
    "गूगल मीट बना दो",
  ])
    assert.ok(asksForMeet(yes), yes);
  for (const no of ["what meetings do I have today", "nice to meet you, add a task", "what was said in the last google meet", "don't add a google meet link", "ഗൂഗിൾ മീറ്റ് ലിങ്ക് വേണ്ട"])
    assert.ok(!asksForMeet(no), no);
  assert.ok(mentionsMeet("Google Meet tomorrow 5 PM with Asha"), "no verb needed to tick the option");
  assert.ok(owesMeet("क्षमा करें, मैं नहीं कर सकता", "", ""));
  assert.ok(!owesMeet("Which day?", "", ""));
});

test("Confirm hands back the Meet link, and the assistant is told it next time", async () => {
  const press = async (tool, args) => confirmCall(createCallToken(tool, args, SECRET), { secret: SECRET, toolbox: await open() });
  const made = await press("create_calendar_event", { title: "Review", ...when, add_meet_link: true });
  assert.deepEqual(made.share, { url: MEET, title: "Review", when: "Tue 15 Dec · 3:00 – 3:30 PM" });
  assert.equal(made.message, "Event added: Review");
  assert.deepEqual(await press("create_calendar_event", { title: "Lunch", ...when }), { ok: true, message: "Event added: Lunch" });
  const added = await press("add_meet_link", { event_id: "e1" });
  assert.deepEqual([added.message, added.share.url], ["Google Meet link added.", "https://meet.google.com/new-link-abc"]);

  const history = toldHistory([
    { role: "assistant", text: "Lined up.", cards: [{ kind: "pending", title: "Add a calendar event", state: "done", message: made.message, share: made.share }] },
    { role: "user", text: "send it to Asha", cards: [] },
  ]);
  assert.match(history.at(-1).content, new RegExp(`Google Meet link: ${MEET}`));
});

// ---------------------------------------------------------------- WhatsApp

test("a WhatsApp link carries the words exactly", () => {
  const words = "Meet at 3 PM & bring ₹500?\nഗൂഗിൾ മീറ്റ്: https://meet.google.com/abc?x=1#y 👍";
  const url = new URL(whatsappUrl(words));
  assert.equal(url.origin + url.pathname, "https://wa.me/");
  assert.equal(url.searchParams.get("text"), words);
  assert.equal(meetInvite({ title: "Review", when: "Tue 15 Dec", url: MEET }), `Review\nTue 15 Dec\nGoogle Meet: ${MEET}`);
});

test("text too long for a link is cut on a whole character and shows it; half an emoji never breaks it", () => {
  const long = "👍".repeat(3000);
  assert.equal(fitsInLink(long), false);
  const text = new URL(whatsappUrl(long)).searchParams.get("text");
  assert.ok(text.endsWith("…") && !text.includes("\uFFFD"));
  assert.ok(encodeURIComponent(text).length <= MAX_LINK_CHARS);
  assert.doesNotThrow(() => whatsappUrl("cut \uD83D"));
  assert.equal(fitsInLink("short"), true);
});

// ---------------------------------------------------------------- reminders

const reminder = (over = {}) => ({ id: "r1", title: "Reminder: Call Ravi", start: "2026-12-14T16:00:00+05:30", end: "2026-12-14T16:15:00+05:30", link: "https://calendar.google.com/x", ...over });

test("a reminder is listed shortly before, calls out at its time, and is never treated as a meeting", () => {
  const now = (hhmm) => buildReminders({ now: at(hhmm), events: [reminder()] });
  assert.equal(now("15:40").length, 0);
  assert.deepEqual([now("15:50")[0].label, now("15:50")[0].notify], ["In 10 min", false]);
  for (const time of ["15:58", "16:00", "16:20"]) {
    const [r, ...rest] = now(time);
    assert.equal(rest.length, 0);
    assert.deepEqual([r.kind, r.notify, r.label, r.headline, r.title, r.detail], ["reminder", true, "Now", "Reminder: Call Ravi", "Call Ravi", "Reminder · 4:00 PM"], time);
  }
  assert.equal(now("16:31").length, 0);
  assert.equal(buildReminders({ now: at("16:00"), events: [reminder({ title: "reminder - pay rent" })] })[0].title, "pay rent");
});

const sent = [];
const send = async (_device, notice) => void sent.push(notice);
async function turnOn() {
  const key = "B".repeat(87);
  await addDevice({ email: "owner@example.com", subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: key, auth: "a".repeat(22) } } }, { send, fetchImpl: async () => new Response("{}") });
  sent.length = 0;
}

test("a reminder reaches the phone at its time, once", async () => {
  await turnOn();
  globalThis.__events = [reminder()];
  assert.equal(await runPush({ now: at("15:45"), send }), 0);
  assert.equal(await runPush({ now: at("15:55"), send }), 0, "not before its time");
  assert.equal(await runPush({ now: at("16:00"), send }), 1);
  assert.deepEqual([sent[0].title, sent[0].ttl, sent[0].url], ["Reminder: Call Ravi", 3600, "https://calendar.google.com/x"]);
  assert.equal(await runPush({ now: at("16:05"), send }), 0);
});

test("at 8 in the morning the tasks and follow-ups that are due are sent, once", async () => {
  await turnOn();
  globalThis.__events = [];
  assert.equal(await runPush({ now: at("07:55"), send }), 0);
  assert.equal(await runPush({ now: at("08:00"), send }), 1);
  assert.deepEqual([sent[0].title, sent[0].body], ["1 thing to do today", "Follow-up due today: Send quote (Acme)"]);
  assert.equal(await runPush({ now: at("08:05"), send }), 0);
  assert.equal(await runPush({ now: at("09:05", "15"), send }), 0, "only in the morning hour");
});

test("a tracker that can't be read never stops the meeting notices", async () => {
  await turnOn();
  globalThis.__trackerDown = true;
  globalThis.__events = [{ id: "m", title: "Review", start: "2026-12-14T08:15:00+05:30", end: "", link: "" }];
  assert.equal(await runPush({ now: at("08:00"), send }), 1);
  assert.match(sent[0].title, /Review starts in 15 min/);
});

test("the evening notice tells meetings and reminders apart", async () => {
  await turnOn();
  globalThis.__events = [
    { id: "m", title: "Review", start: "2026-12-14T11:00:00+05:30", end: "" },
    reminder(),
  ];
  assert.equal(await runPush({ now: at("20:00", "13"), send }), 1);
  assert.equal(sent[0].title, "Tomorrow: 1 meeting and 1 reminder");
});
