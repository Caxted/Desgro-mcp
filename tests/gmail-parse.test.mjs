import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeEntities,
  evaluateThreadForReply,
  extractBody,
  headerMap,
  htmlToText,
  looksAutomated,
  parseAddress,
  rankNeedsReply,
  summarizeMessage,
} from "../src/lib/gmail-parse.ts";

const ME = "me@example.com";
const NOW = Date.parse("2026-12-14T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const b64 = (s) => Buffer.from(s, "utf8").toString("base64url");
const hdrs = (o) => Object.entries(o).map(([name, value]) => ({ name, value }));

/** Builds a minimal Gmail "metadata"-format message. */
function msg({ id = "m1", threadId = "t1", labels = ["INBOX"], from, to = ME, subject = "Hello", snippet = "", daysAgo = 1, extra = {} }) {
  return {
    id,
    threadId,
    labelIds: labels,
    snippet,
    internalDate: String(NOW - daysAgo * DAY),
    payload: { headers: hdrs({ From: from, To: to, Subject: subject, ...extra }) },
  };
}

// ---------- addresses & headers ----------

test("parseAddress handles the common From shapes", () => {
  assert.deepEqual(parseAddress('"Asha K" <asha@x.com>'), { name: "Asha K", email: "asha@x.com" });
  assert.deepEqual(parseAddress("Asha K <asha@x.com>"), { name: "Asha K", email: "asha@x.com" });
  assert.deepEqual(parseAddress("<asha@x.com>"), { name: "", email: "asha@x.com" });
  assert.deepEqual(parseAddress("asha@x.com"), { name: "", email: "asha@x.com" });
  assert.deepEqual(parseAddress(""), { name: "", email: "" });
  assert.deepEqual(parseAddress("garbage"), { name: "", email: "" });
});

test("headerMap lower-cases names and keeps the first duplicate", () => {
  const h = headerMap([
    { name: "Subject", value: "first" },
    { name: "SUBJECT", value: "second" },
    { name: "From", value: "a@b.com" },
  ]);
  assert.equal(h["subject"], "first");
  assert.equal(h["from"], "a@b.com");
  assert.deepEqual(headerMap(null), {});
});

// ---------- text ----------

test("decodeEntities handles named, decimal and hex entities and leaves unknowns alone", () => {
  assert.equal(decodeEntities("Tom &amp; Jerry &#39;s &#x41; &lt;b&gt; &bogus;"), "Tom & Jerry 's A <b> &bogus;");
  assert.equal(decodeEntities("&#99999999999;"), "&#99999999999;"); // out of range must not throw
});

test("htmlToText strips tags/styles/scripts and keeps paragraph breaks", () => {
  const html = `<html><head><style>p{color:red}</style></head><body>
    <p>Hi&nbsp;Sam,</p><p>Can you <b>review</b> this?<br>Thanks &amp; regards</p>
    <script>alert(1)</script></body></html>`;
  const text = htmlToText(html);
  assert.ok(text.includes("Hi Sam,"));
  assert.ok(text.includes("Can you review this?"));
  assert.ok(text.includes("Thanks & regards"));
  assert.ok(!text.includes("alert"));
  assert.ok(!text.includes("color:red"));
});

test("htmlToText stays fast on hostile input (a malicious email must not be able to freeze the server)", () => {
  const hostile = {
    "<<<<": "<".repeat(200_000),
    "unclosed <style>": "<style>".repeat(28_000),
    "unclosed comments": "<!--".repeat(50_000),
    "tag openers, no >": "<a ".repeat(65_000),
    "tag openers + one far >": "<a ".repeat(60_000) + ">",
    "entity-like": "&a".repeat(100_000),
    "nested tags": "<div>".repeat(40_000),
    "huge body": "x".repeat(5_000_000),
  };
  for (const [label, input] of Object.entries(hostile)) {
    const start = Date.now();
    htmlToText(input);
    const ms = Date.now() - start;
    assert.ok(ms < 500, `${label} took ${ms}ms`);
  }
});

test("htmlToText keeps literal '<' signs and text after an unclosed tag", () => {
  assert.equal(htmlToText("if a < b and c > d then <b>go</b>"), "if a < b and c > d then go");
  assert.equal(htmlToText("before <a href='x'"), "before <a href='x'");
  assert.equal(htmlToText("<p>one</p><p>two</p>"), "one\ntwo");
});

test("htmlToText drops comments and Outlook conditional blobs but keeps the message", () => {
  const html = `<!--[if gte mso 9]><xml><o:OfficeDocumentSettings/></xml><![endif]--><p>Real <b>message</b></p><!-- trailing`;
  assert.equal(htmlToText(html), "Real message");
});

test("htmlToText does not glue words across inline tags or split words inside them", () => {
  assert.equal(htmlToText("Hel<b>lo</b> wor<span>ld</span>"), "Hello world");
  assert.equal(htmlToText("line one<br>line two<br/>line three"), "line one\nline two\nline three");
});

test("extractBody prefers text/plain over HTML in multipart/alternative", () => {
  const payload = {
    mimeType: "multipart/alternative",
    parts: [
      { mimeType: "text/plain", body: { data: b64("Plain version\nline two") } },
      { mimeType: "text/html", body: { data: b64("<p>HTML <b>version</b></p>") } },
    ],
  };
  const { text, attachments } = extractBody(payload);
  assert.equal(text, "Plain version\nline two");
  assert.deepEqual(attachments, []);
});

test("extractBody falls back to HTML and lists attachments without reading them", () => {
  const payload = {
    mimeType: "multipart/mixed",
    parts: [
      { mimeType: "text/html", body: { data: b64("<div>Only <i>html</i> here</div>") } },
      { mimeType: "application/pdf", filename: "invoice.pdf", body: { attachmentId: "att1", size: 2048 } },
    ],
  };
  const { text, attachments } = extractBody(payload);
  assert.equal(text, "Only html here");
  assert.deepEqual(attachments, [{ filename: "invoice.pdf", mime_type: "application/pdf", size: 2048 }]);
});

test("extractBody copes with nested multiparts, unicode, and empty payloads", () => {
  const nested = {
    mimeType: "multipart/mixed",
    parts: [{ mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64("Café ☕ — नमस्ते") } }] }],
  };
  assert.equal(extractBody(nested).text, "Café ☕ — नमस्ते");
  assert.equal(extractBody(null).text, "");
  assert.equal(extractBody({ mimeType: "text/plain" }).text, "");
});

// ---------- summaries ----------

test("summarizeMessage maps headers, labels and the date", () => {
  const s = summarizeMessage(
    msg({ from: '"Asha" <asha@x.com>', subject: "Proposal", snippet: "It&#39;s ready", labels: ["INBOX", "UNREAD", "STARRED"], daysAgo: 2 })
  );
  assert.equal(s.from.email, "asha@x.com");
  assert.equal(s.subject, "Proposal");
  assert.equal(s.snippet, "It's ready");
  assert.equal(s.unread, true);
  assert.equal(s.starred, true);
  assert.equal(s.important, false);
  assert.equal(s.received_at, new Date(NOW - 2 * DAY).toISOString());
  assert.ok(s.link.endsWith("/t1"));
});

test("summarizeMessage tolerates a nearly empty message", () => {
  const s = summarizeMessage({});
  assert.equal(s.subject, "(no subject)");
  assert.equal(s.received_at, "");
  assert.equal(s.unread, false);
});

// ---------- automated mail ----------

test("looksAutomated flags bulk/notification mail and lets people through", () => {
  const none = new Set();
  assert.ok(looksAutomated({ "list-unsubscribe": "<mailto:x>" }, none, "news@shop.com"));
  assert.ok(looksAutomated({ "auto-submitted": "auto-generated" }, none, "x@y.com"));
  assert.ok(looksAutomated({ precedence: "bulk" }, none, "x@y.com"));
  assert.ok(looksAutomated({}, new Set(["CATEGORY_PROMOTIONS"]), "x@y.com"));
  assert.ok(looksAutomated({}, none, "noreply@github.com"));
  assert.ok(looksAutomated({}, none, "no-reply@accounts.google.com"));
  assert.ok(looksAutomated({}, none, "notifications@github.com"));
  assert.equal(looksAutomated({ "auto-submitted": "no" }, none, "asha@client.com"), false);
  assert.equal(looksAutomated({}, none, "asha@client.com"), false);
  assert.equal(looksAutomated({}, none, "reply.asha@client.com"), false);
});

// ---------- needs a reply ----------

test("a thread whose last message is from someone else needs a reply", () => {
  const thread = {
    id: "t1",
    messages: [
      msg({ id: "a", from: ME, labels: ["SENT"], daysAgo: 4 }),
      msg({ id: "b", from: '"Asha" <asha@client.com>', labels: ["INBOX", "UNREAD"], snippet: "Can you send the quote?", daysAgo: 3 }),
    ],
  };
  const item = evaluateThreadForReply(thread, ME, NOW);
  assert.ok(item);
  assert.equal(item.message_id, "b");
  assert.equal(item.waiting_days, 3);
  assert.equal(item.unread, true);
  assert.equal(item.has_question, true);
  assert.equal(item.addressed_to_me, true);
});

test("a thread I replied to last does not need a reply", () => {
  const thread = {
    id: "t1",
    messages: [
      msg({ id: "a", from: "asha@client.com", daysAgo: 4 }),
      msg({ id: "b", from: ME, labels: ["SENT"], daysAgo: 3 }),
    ],
  };
  assert.equal(evaluateThreadForReply(thread, ME, NOW), null);
});

test("sender comparison ignores case, and drafts are ignored when finding the last message", () => {
  const thread = {
    id: "t1",
    messages: [
      msg({ id: "a", from: "asha@client.com", daysAgo: 4 }),
      msg({ id: "b", from: "ME@Example.com", labels: ["SENT"], daysAgo: 3 }),
    ],
  };
  assert.equal(evaluateThreadForReply(thread, ME, NOW), null);

  const withDraft = {
    id: "t2",
    messages: [msg({ id: "a", from: "asha@client.com", daysAgo: 2 }), msg({ id: "d", from: ME, labels: ["DRAFT"], daysAgo: 1 })],
  };
  assert.equal(evaluateThreadForReply(withDraft, ME, NOW)?.message_id, "a");
});

test("newsletters, notifications and spam never show up as needing a reply", () => {
  const cases = [
    msg({ from: "Shop <deals@shop.com>", extra: { "List-Unsubscribe": "<mailto:u@shop.com>" } }),
    msg({ from: "GitHub <notifications@github.com>" }),
    msg({ from: "x@y.com", labels: ["INBOX", "CATEGORY_PROMOTIONS"] }),
    msg({ from: "x@y.com", labels: ["SPAM"] }),
    msg({ from: "x@y.com", labels: ["TRASH"] }),
  ];
  for (const m of cases) assert.equal(evaluateThreadForReply({ id: "t", messages: [m] }, ME, NOW), null);
});

test("empty and message-less threads are skipped", () => {
  assert.equal(evaluateThreadForReply({ id: "t", messages: [] }, ME, NOW), null);
  assert.equal(evaluateThreadForReply({ id: "t" }, ME, NOW), null);
});

test("rankNeedsReply puts direct+starred+important+unread first, then longest-waiting", () => {
  const mk = (over) => ({
    thread_id: "t", message_id: "m", from: { name: "", email: "x@y.com" }, subject: "s", snippet: "",
    received_at: new Date(NOW - 1 * DAY).toISOString(), waiting_days: 1,
    unread: false, starred: false, important: false, addressed_to_me: false, has_question: false, link: "",
    ...over,
  });
  const cc = mk({ thread_id: "cc", addressed_to_me: false });
  const direct = mk({ thread_id: "direct", addressed_to_me: true });
  const starred = mk({ thread_id: "starred", addressed_to_me: true, starred: true });
  const oldDirect = mk({ thread_id: "oldDirect", addressed_to_me: true, received_at: new Date(NOW - 9 * DAY).toISOString() });

  const order = rankNeedsReply([cc, direct, oldDirect, starred]).map((i) => i.thread_id);
  assert.deepEqual(order, ["starred", "oldDirect", "direct", "cc"]);
});
