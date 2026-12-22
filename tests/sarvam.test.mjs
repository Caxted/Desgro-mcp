// Translation, read aloud and the Sarvam key check. Sarvam is a pretend one; nothing here touches the network.
import test from "node:test";
import assert from "node:assert/strict";

const { translate, translateMany, splitText, CHUNK_CHARS } = await import("@/lib/sarvam/translate");
const { speak, SPEECH_CHUNK_CHARS } = await import("@/lib/sarvam/speech");
const { listen, audioType } = await import("@/lib/sarvam/listen");
const { cleanSarvamKey, verifySarvamKey } = await import("@/lib/sarvam/key");
const { isLanguage, scriptLanguage } = await import("@/lib/sarvam/languages");

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
/** Answers each line with "ML:<line>" and records what was asked. */
function fake(calls, answer = (input) => input.split("\n").map((l) => `ML:${l}`).join("\n")) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, key: init.headers["api-subscription-key"], body });
    return reply(body.input === undefined ? { audios: ["c291bmQ="] } : { translated_text: answer(body.input) });
  };
}

test("only the three chosen languages, told apart by their script", () => {
  for (const code of ["en-IN", "ml-IN", "hi-IN"]) assert.ok(isLanguage(code));
  assert.ok(!isLanguage("ta-IN"));
  assert.equal(scriptLanguage("Two meetings today"), "en-IN");
  assert.equal(scriptLanguage("ഇന്ന് 2 meetings ഉണ്ട്"), "ml-IN");
  assert.equal(scriptLanguage("आज दो meetings हैं"), "hi-IN");
});

test("lists keep their lines, and one request carries them all", async () => {
  const calls = [];
  const out = await translateMany(["Today:\n\n- Call Ravi\n- Send quote", "  Setup "], "ml-IN", "secret", fake(calls));
  assert.deepEqual(out, ["ML:Today:\n\nML:- Call Ravi\nML:- Send quote", "  ML:Setup "]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].key, "secret");
  assert.equal(calls[0].body.model, "sarvam-translate:v1");
  assert.equal(calls[0].body.source_language_code, "en-IN");
});

test("amounts and text already in that language cost nothing", async () => {
  const calls = [];
  assert.deepEqual(await translateMany(["₹12,34,567", "ഇന്ന്"], "ml-IN", "k", fake(calls)), ["₹12,34,567", "ഇന്ന്"]);
  assert.equal(await translate("Hello", "en-IN", "k", fake(calls)), "Hello");
  assert.equal(calls.length, 0);
});

test("if the lines don't come back one for one, each is asked for on its own", async () => {
  const calls = [];
  const out = await translate("one\ntwo", "ml-IN", "k", fake(calls, (input) => `ML:${input.replace(/\n/g, " ")}`));
  assert.equal(out, "ML:one\nML:two");
  assert.equal(calls.length, 3);
});

test("many lines go in small groups, and only a merged group is split up", async () => {
  const calls = [];
  const lines = Array.from({ length: 24 }, (_, i) => `item ${i}`);
  // Joins two lines whenever both "item 9" and "item 10" are in the same request.
  const merges = (input) => input.replace("item 9\nitem 10", "item 9 item 10").split("\n").map((l) => `ML:${l}`).join("\n");
  const out = await translateMany(lines, "ml-IN", "k", fake(calls, merges));
  assert.deepEqual(out, lines.map((l) => `ML:${l}`));
  assert.ok(calls.every((c) => c.body.input.split("\n").length <= 8));
  assert.ok(calls.length <= 9, `expected a few extra requests, not one per line: ${calls.length}`);
});

test("a dollar sign in a translation is kept as it is", async () => {
  assert.equal(await translate("price", "ml-IN", "k", fake([], () => "$& $1")), "$& $1");
});

test("long text is split within the limit without losing words", async () => {
  const text = "Call the supplier today. ".repeat(200);
  const pieces = splitText(text);
  assert.ok(pieces.length > 1 && pieces.every((p) => p.length <= CHUNK_CHARS));
  assert.equal(pieces.join(" "), text.trim());
  const calls = [];
  await translate(text, "hi-IN", "k", fake(calls));
  assert.ok(calls.every((c) => c.body.input.length <= CHUNK_CHARS));
});

test("reading aloud uses the voice of the text's language, in pieces", async () => {
  const calls = [];
  const audio = await speak("ഇന്ന് യോഗമുണ്ട്. ".repeat(250), "k", fake(calls));
  assert.equal(audio.length, calls.length);
  assert.ok(calls.length > 1 && calls.every((c) => c.body.text.length <= SPEECH_CHUNK_CHARS));
  assert.equal(calls[0].url, "https://api.sarvam.ai/text-to-speech");
  assert.equal(calls[0].body.target_language_code, "ml-IN");
});

test("failures become plain messages", async () => {
  const run = (f) => translate("Hello", "hi-IN", "secret", f);
  await assert.rejects(run(async () => reply({}, 403)), /API key/);
  await assert.rejects(run(async () => reply({}, 402)), /credits/);
  await assert.rejects(run(async () => Promise.reject(new Error("offline"))), /reach/);
  await assert.rejects(speak("Hello", "k", async () => reply({})), /couldn't do that/);
});

test("the key check tells a good key from a bad one", async () => {
  assert.equal(cleanSarvamKey(' "sk_abcdefghijklmnopqrstuvwx" '), "sk_abcdefghijklmnopqrstuvwx");
  assert.equal(cleanSarvamKey("short"), null);
  assert.deepEqual(await verifySarvamKey("k", async () => reply({}, 400)), { ok: true });
  assert.equal((await verifySarvamKey("k", async () => reply({}, 403))).why, "refused");
  assert.equal((await verifySarvamKey("k", async () => reply({}, 500))).why, "other");
});

test("a recording is sent as a file, and the words come back", async () => {
  const calls = [];
  const words = await listen(new TextEncoder().encode("sound").buffer, "audio/webm", "secret", async (url, init) => {
    calls.push({ url, init });
    return reply({ transcript: "  ഇന്ന് എന്താണ്?  ", language_code: "ml-IN" });
  });
  assert.equal(words, "ഇന്ന് എന്താണ്?");
  const { url, init } = calls[0];
  assert.equal(url, "https://api.sarvam.ai/speech-to-text");
  assert.equal(init.headers["api-subscription-key"], "secret");
  assert.equal(init.headers["Content-Type"], undefined, "fetch must write the upload header itself");
  const file = init.body.get("file");
  assert.deepEqual([file.name, file.type, await file.text()], ["speech.webm", "audio/webm", "sound"]);
  assert.equal(init.body.get("model"), "saaras:v4");
});

test("only the kinds of sound a browser records are taken", () => {
  assert.equal(audioType("audio/webm;codecs=opus"), "audio/webm");
  assert.equal(audioType("Audio/MP4"), "audio/mp4");
  for (const bad of ["multipart/form-data", "text/plain", "audio/anything", null]) assert.equal(audioType(bad), null);
});
