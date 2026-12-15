// Runs the REAL src/lib/gmail.ts against a fake Gmail API (see tests/support/hooks.mjs).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ME, googleError, makeFakeGmail, msg, thread } from "./support/fake-gmail.mjs";
import {
  emailsNeedingReply,
  getEmail,
  getInboxCounts,
  getMyAddress,
  listInbox,
  searchEmails,
} from "../src/lib/gmail.ts";
import { GoogleConnectionError } from "../src/lib/google-errors.ts";

const b64 = (s) => Buffer.from(s, "utf8").toString("base64url");
const install = (opts) => (globalThis.__fakeGmail = makeFakeGmail(opts));
beforeEach(() => delete globalThis.__fakeGmail);

// ---------- emailsNeedingReply ----------

test("emailsNeedingReply asks Gmail for recent, human-looking inbox threads", async () => {
  const fake = install({ threadIds: [] });
  await emailsNeedingReply({ days: 3, max: 5 });
  const list = fake.callsTo("threads.list")[0].args;
  assert.equal(list.userId, "me");
  assert.equal(list.maxResults, 20); // max * 4, to leave room for automated threads we'll discard
  assert.match(list.q, /in:inbox/);
  assert.match(list.q, /newer_than:3d/);
  for (const c of ["promotions", "social", "updates", "forums"]) assert.ok(list.q.includes(`-category:${c}`), c);
});

test("emailsNeedingReply fetches metadata only (never full bodies)", async () => {
  const fake = install({
    threadIds: ["a"],
    threads: { a: thread("a", msg({ id: "a1", threadId: "a", from: "Asha <asha@client.com>" })) },
  });
  await emailsNeedingReply();
  const get = fake.callsTo("threads.get")[0].args;
  assert.equal(get.format, "metadata");
  for (const h of ["From", "To", "Subject", "Date", "List-Unsubscribe", "Auto-Submitted"]) assert.ok(get.metadataHeaders.includes(h), h);
});

test("emailsNeedingReply returns only real people, urgent first, capped at max", async () => {
  const fake = install({
    threadIds: ["quiet", "starred", "news", "mine", "old"],
    threads: {
      quiet: thread("quiet", msg({ id: "q", threadId: "quiet", from: "Bo <bo@x.com>", daysAgo: 1 })),
      starred: thread("starred", msg({ id: "s", threadId: "starred", from: "Cy <cy@x.com>", labels: ["INBOX", "STARRED"], daysAgo: 1 })),
      news: thread("news", msg({ id: "n", threadId: "news", from: "Shop <deals@shop.com>", extra: { "List-Unsubscribe": "<mailto:u@shop.com>" } })),
      mine: thread("mine",
        msg({ id: "m1", threadId: "mine", from: "Di <di@x.com>", daysAgo: 3 }),
        msg({ id: "m2", threadId: "mine", from: ME, labels: ["SENT"], daysAgo: 2 })),
      old: thread("old", msg({ id: "o", threadId: "old", from: "Ed <ed@x.com>", daysAgo: 6 })),
    },
  });
  const out = await emailsNeedingReply({ days: 7, max: 2 });
  assert.equal(out.threads_scanned, 5);
  assert.equal(out.window_days, 7);
  assert.deepEqual(out.items.map((i) => i.thread_id), ["starred", "old"]);
  // the newsletter, and the thread I already answered, are gone
  const all = await emailsNeedingReply({ days: 7, max: 25 });
  assert.deepEqual(all.items.map((i) => i.thread_id).sort(), ["old", "quiet", "starred"]);
  assert.ok(fake.callsTo("getProfile").length <= 2);
});

test("emailsNeedingReply clamps absurd inputs instead of passing them to Gmail", async () => {
  const fake = install({ threadIds: [] });
  await emailsNeedingReply({ days: 100000, max: 100000 });
  await emailsNeedingReply({ days: -5, max: 0 });
  await emailsNeedingReply({ days: Number.NaN, max: Number.POSITIVE_INFINITY });
  const [a, b, c] = fake.callsTo("threads.list").map((x) => x.args);
  assert.match(a.q, /newer_than:60d/);
  assert.equal(a.maxResults, 50);
  assert.match(b.q, /newer_than:1d/);
  assert.equal(b.maxResults, 4);
  assert.match(c.q, /newer_than:7d/); // NaN falls back to the default
  assert.ok(c.maxResults <= 50);
});

test("emailsNeedingReply never has more than 5 requests in flight", async () => {
  const ids = Array.from({ length: 30 }, (_, i) => `t${i}`);
  const fake = install({
    threadIds: ids,
    threads: Object.fromEntries(ids.map((id) => [id, thread(id, msg({ id: id + "m", threadId: id, from: `P <p-${id}@x.com>` }))])),
  });
  const out = await emailsNeedingReply({ max: 25 });
  assert.equal(out.items.length, 25);
  assert.ok(fake.maxInFlight <= 5, `saw ${fake.maxInFlight} at once`);
  assert.ok(fake.maxInFlight > 1, "should actually run in parallel");
});

test("a thread deleted between list and get is skipped, not fatal", async () => {
  install({
    threadIds: ["gone", "ok"],
    threads: { ok: thread("ok", msg({ id: "o", threadId: "ok", from: "Fay <fay@x.com>" })) },
  });
  const out = await emailsNeedingReply();
  assert.deepEqual(out.items.map((i) => i.thread_id), ["ok"]);
  assert.equal(out.threads_scanned, 2);
});

test("an empty inbox gives an empty, well-formed result", async () => {
  install({ threadIds: [] });
  assert.deepEqual(await emailsNeedingReply(), { window_days: 7, threads_scanned: 0, items: [] });
});

// ---------- listing & searching ----------

test("listInbox asks for INBOX, honours unread_only and clamps max", async () => {
  const fake = install({
    messageIds: ["m1", "m2"],
    messages: {
      m1: msg({ id: "m1", from: "A <a@x.com>", labels: ["INBOX", "UNREAD"] }),
      m2: msg({ id: "m2", from: "B <b@x.com>" }),
    },
  });
  const all = await listInbox({ max: 999 });
  assert.deepEqual(all.map((m) => m.id), ["m1", "m2"]); // order preserved
  assert.equal(all[0].unread, true);
  const first = fake.callsTo("messages.list")[0].args;
  assert.deepEqual(first.labelIds, ["INBOX"]);
  assert.equal(first.maxResults, 25);
  assert.equal(first.q, undefined);

  await listInbox({ unreadOnly: true });
  assert.equal(fake.callsTo("messages.list")[1].args.q, "is:unread");
});

test("listInbox skips messages that vanish mid-request", async () => {
  install({ messageIds: ["gone", "m2"], messages: { m2: msg({ id: "m2", from: "B <b@x.com>" }) } });
  assert.deepEqual((await listInbox()).map((m) => m.id), ["m2"]);
});

test("searchEmails passes the Gmail query through, trimmed and length-capped", async () => {
  const fake = install({ messageIds: [] });
  await searchEmails({ query: "  from:asha has:attachment  " });
  assert.equal(fake.callsTo("messages.list")[0].args.q, "from:asha has:attachment");
  await searchEmails({ query: "x".repeat(900) });
  assert.equal(fake.callsTo("messages.list")[1].args.q.length, 500);
  await assert.rejects(() => searchEmails({ query: "   " }), /must not be empty/);
});

// ---------- one email ----------

test("getEmail rejects malformed ids before calling Google", async () => {
  const fake = install({});
  for (const bad of ["../../x", "a b", "", "a".repeat(65), "id;drop"]) {
    await assert.rejects(() => getEmail(bad), /Invalid email id/, bad);
  }
  assert.equal(fake.calls.length, 0);
});

test("getEmail returns text, caps the length, and lists attachments without fetching them", async () => {
  const full = {
    ...msg({ id: "m9", from: "Gus <gus@x.com>", subject: "Invoice", extra: { Cc: "boss@x.com" } }),
    payload: {
      mimeType: "multipart/mixed",
      headers: msg({ id: "m9", from: "Gus <gus@x.com>", subject: "Invoice", extra: { Cc: "boss@x.com" } }).payload.headers,
      parts: [
        { mimeType: "text/plain", body: { data: b64("Hello. ".repeat(500)) } },
        { mimeType: "application/pdf", filename: "inv.pdf", body: { attachmentId: "att", size: 9000 } },
      ],
    },
  };
  const fake = install({ messages: { m9: full } });
  const email = await getEmail("m9", 300);
  assert.equal(fake.callsTo("messages.get")[0].args.format, "full");
  assert.equal(email.subject, "Invoice");
  assert.equal(email.cc, "boss@x.com");
  assert.equal(email.body.length, 300);
  assert.equal(email.body_truncated, true);
  assert.deepEqual(email.attachments, [{ filename: "inv.pdf", mime_type: "application/pdf", size: 9000 }]);
  assert.equal(fake.callsTo("messages.get").length, 1, "must not download the attachment");
});

// ---------- counts & identity ----------

test("getInboxCounts maps Gmail's label counts, defaulting to zero", async () => {
  install({ counts: { threadsUnread: 4, messagesUnread: 9, threadsTotal: 120 } });
  assert.deepEqual(await getInboxCounts(), { unread_threads: 4, unread_messages: 9, total_threads: 120 });
  install({ counts: {} });
  assert.deepEqual(await getInboxCounts(), { unread_threads: 0, unread_messages: 0, total_threads: 0 });
});

test("my address is looked up once and then cached", async () => {
  const fake = install({});
  assert.equal(await getMyAddress(), ME);
  assert.equal(await getMyAddress(), ME);
  assert.ok(fake.callsTo("getProfile").length <= 1);
});

// ---------- failures become actionable messages ----------

test("every Google failure surfaces as a GoogleConnectionError with a next step", async () => {
  const cases = [
    ["scope_missing", googleError(403, { error: { message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }] } }, "Request had insufficient authentication scopes.")],
    ["expired", googleError(400, { error: "invalid_grant" }, "invalid_grant")],
    ["api_disabled", googleError(403, { error: { message: "Gmail API has not been used in project 1 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=1 then retry.", errors: [{ reason: "accessNotConfigured" }] } }, "Gmail API has not been used in project 1 before or it is disabled.")],
    ["other", googleError(500, {}, "backend exploded")],
  ];
  for (const [code, err] of cases) {
    for (const run of [() => getInboxCounts(), () => listInbox(), () => emailsNeedingReply(), () => getEmail("abc")]) {
      globalThis.__fakeGmail = makeFakeGmail({ fail: () => err });
      await assert.rejects(run, (e) => e instanceof GoogleConnectionError && e.code === code, `${code}`);
    }
  }
});

test("Google not connected surfaces as not_connected, pointing at Setup", async () => {
  globalThis.__fakeGmail = null; // the stub throws the same error the real client throws when nothing is connected
  for (const run of [() => getInboxCounts(), () => listInbox(), () => emailsNeedingReply(), () => getEmail("abc")]) {
    await assert.rejects(run, (e) => e instanceof GoogleConnectionError && e.code === "not_connected" && /Setup/.test(e.message));
  }
});
