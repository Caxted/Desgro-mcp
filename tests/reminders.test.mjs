// Phase 3: "what needs me right now". The rules (pure, with a fixed clock), the gatherer (against the
// fake Google APIs) and the MCP tool. All times are India time, like the app.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { googleError, makeFakeGmail, msg, thread } from "./support/fake-gmail.mjs";
import { buildReminders, istDate, summarizeReminders } from "../src/lib/reminders.ts";
import { gatherReminders } from "../src/lib/reminders-source.ts";
import { buildServer } from "../src/lib/mcp-server.ts";

const at = (hhmm, day = "2026-12-14") => `${day}T${hhmm}:00+05:30`;
const NOW = new Date(at("09:50"));
const event = (over = {}) => ({ id: "e1", title: "Team standup", start: at("10:00"), end: at("10:30"), all_day: false, meet_link: "https://meet.google.com/abc", link: "", guests: 4, ...over });
const task = (over = {}) => ({ id: "t1", title: "Send quote", status: "todo", priority: "medium", due_date: "2026-12-14", client_name: "Brightside", ...over });
const followup = (over = {}) => ({ id: "f1", note: "Ask for feedback", due_date: "2026-12-14", client_name: "Studio M", ...over });
const waitingMail = (over = {}) => ({ thread_id: "th1", message_id: "m1", from: { name: "Asha Menon", email: "asha@x.example" }, subject: "Quote?", waiting_days: 3, link: "https://mail.google.com/mail/u/0/#inbox/th1", ...over });
const kinds = (list) => list.map((r) => r.kind);

// ======================================================================
// meetings
// ======================================================================

test("a meeting that starts within 15 minutes is a high-urgency reminder worth a pop-up", () => {
  const [r, ...rest] = buildReminders({ now: NOW, events: [event()] });
  assert.equal(rest.length, 0);
  assert.equal(r.kind, "meeting_soon");
  assert.equal(r.urgency, "high");
  assert.equal(r.notify, true);
  assert.equal(r.label, "In 10 min");
  assert.equal(r.headline, "Team standup starts in 10 min");
  assert.equal(r.detail, "Meeting · 10:00 AM · 4 guests");
  assert.equal(r.href, "https://meet.google.com/abc");
  assert.equal(r.actionLabel, "Join");
});

test("the 15-minute line is exact; farther meetings, finished ones, all-day and broken ones stay quiet", () => {
  const list = (e, now = new Date(at("09:45"))) => buildReminders({ now, events: [e] });
  assert.equal(list(event({ start: at("10:00") })).length, 1, "exactly 15 minutes away counts");
  assert.equal(list(event({ start: at("10:01") })).length, 0, "16 minutes away does not");
  assert.equal(buildReminders({ now: new Date("2026-12-14T09:59:30+05:30"), events: [event()] })[0].label, "In 1 min", "30 seconds away reads as 1 minute, never 0");
  assert.equal(list(event({ start: at("08:00"), end: at("08:30") })).length, 0, "already over");
  assert.equal(list(event({ all_day: true, start: "2026-12-14", end: "2026-12-15" })).length, 0, "all-day events don't ping");
  assert.equal(list(event({ start: "garbage" })).length, 0, "an unreadable time is skipped, not a crash");
  assert.equal(buildReminders({ now: NOW, events: [event()] }, { leadMinutes: 5 }).length, 0, "the lead time can be shortened");
  assert.equal(buildReminders({ now: NOW, events: [event({ start: at("10:40"), end: at("11:00") })] }, { leadMinutes: 60 }).length, 1, "...or lengthened");
});

test("a meeting that has already started shows as on now, without a pop-up", () => {
  const during = buildReminders({ now: new Date(at("10:05")), events: [event()] });
  assert.deepEqual(kinds(during), ["meeting_now"]);
  assert.equal(during[0].notify, false);
  assert.equal(during[0].urgency, "medium");
  assert.equal(buildReminders({ now: new Date(at("10:30")), events: [event()] }).length, 0, "gone once it ends");

  const noEnd = event({ end: "" });
  assert.equal(buildReminders({ now: new Date(at("10:05")), events: [noEnd] }).length, 1, "with no end time, on now for a few minutes");
  assert.equal(buildReminders({ now: new Date(at("10:20")), events: [noEnd] }).length, 0);
});

test("a meeting that is moved gets a new id, so it can alert again; the same meeting keeps its id", () => {
  const a = buildReminders({ now: NOW, events: [event()] })[0].id;
  const again = buildReminders({ now: new Date(at("09:51")), events: [event()] })[0].id;
  const moved = buildReminders({ now: new Date(at("10:50")), events: [event({ start: at("11:00"), end: at("11:30") })] })[0].id;
  assert.equal(a, again);
  assert.notEqual(a, moved);
});

// ======================================================================
// tasks, follow-ups, emails
// ======================================================================

test("tasks: overdue and due-today count; future, finished and undated ones don't", () => {
  const list = buildReminders({
    now: NOW,
    tasks: [
      task({ id: "a", title: "Overdue", due_date: "2026-12-12" }),
      task({ id: "b", title: "Today", due_date: "2026-12-14" }),
      task({ id: "c", title: "Today and urgent", due_date: "2026-12-14", priority: "high" }),
      task({ id: "d", title: "Tomorrow", due_date: "2026-12-15" }),
      task({ id: "e", title: "Done already", due_date: "2026-12-10", status: "done" }),
      task({ id: "f", title: "No date", due_date: "" }),
      task({ id: "g", title: "Odd date", due_date: "next week" }),
    ],
  });
  assert.deepEqual(list.map((r) => r.title), ["Overdue", "Today and urgent", "Today"]);
  assert.deepEqual(list.map((r) => [r.kind, r.urgency, r.label]), [
    ["task_overdue", "high", "Overdue"],
    ["task_due_today", "high", "Due today"],
    ["task_due_today", "medium", "Due today"],
  ]);
  assert.equal(list[0].detail, "Task · Brightside · was due 12 Dec");
  assert.equal(list[0].headline, "Task overdue: Overdue");
  assert.equal(list[1].detail, "Task · Brightside · high priority");
});

test("follow-ups: overdue is high, due today is medium, later ones wait", () => {
  const list = buildReminders({
    now: NOW,
    followups: [followup({ id: "x", note: "Late", due_date: "2026-12-10" }), followup({ id: "y" }), followup({ id: "z", note: "Later", due_date: "2026-12-20" })],
  });
  assert.deepEqual(list.map((r) => [r.title, r.kind, r.urgency]), [
    ["Late", "followup_overdue", "high"],
    ["Ask for feedback", "followup_due", "medium"],
  ]);
  assert.equal(list[0].headline, "Follow-up overdue: Late (Studio M)");
  assert.equal(list[0].detail, "Follow-up · Studio M · was due 10 Dec");
});

test("emails: only ones that have waited 2+ days, at most three, longer waits rank higher, with a link", () => {
  const mails = [1, 2, 3, 4, 5].map((n) => waitingMail({ thread_id: `th${n}`, waiting_days: n, subject: `Subject ${n}` }));
  const list = buildReminders({ now: NOW, waiting: mails });
  assert.equal(list.length, 3, "the day-1 email is too fresh, and the list is capped at three");
  assert.ok(list.every((r) => r.kind === "email_waiting"));
  assert.deepEqual(list.map((r) => r.urgency), ["medium", "low", "low"], "the 4-day wait outranks the shorter ones");
  assert.deepEqual(list.map((r) => r.title), ["Subject 4", "Subject 2", "Subject 3"]);
  assert.equal(list[0].actionLabel, "Open");
  assert.match(list[0].href, /^https:\/\/mail\.google\.com\//);

  const four = buildReminders({ now: NOW, waiting: [waitingMail({ waiting_days: 4 })] })[0];
  const three = buildReminders({ now: NOW, waiting: [waitingMail({ waiting_days: 3 })] })[0];
  assert.equal(four.urgency, "medium");
  assert.equal(three.urgency, "low");
  assert.equal(three.label, "Waiting 3 days");
  assert.equal(three.detail, "Email · from Asha Menon");
});

// ======================================================================
// ordering, limits, time zone, wording
// ======================================================================

test("everything is ordered by urgency, then by kind, and capped", () => {
  const input = {
    now: NOW,
    events: [event()],
    tasks: [task({ title: "Due today" })],
    followups: [followup({ note: "Late", due_date: "2026-12-01" })],
    waiting: [waitingMail()],
  };
  const list = buildReminders(input);
  assert.deepEqual(kinds(list), ["meeting_soon", "followup_overdue", "task_due_today", "email_waiting"]);
  assert.deepEqual(kinds(buildReminders(input, { limit: 2 })), ["meeting_soon", "followup_overdue"]);
});

test("'today' means today in India, not on the server: just after midnight in India the day has already turned", () => {
  const justAfterMidnightIST = new Date("2026-12-14T19:00:00Z"); // 00:30 on 15 Dec in India
  assert.equal(istDate(justAfterMidnightIST), "2026-12-15");
  const list = buildReminders({
    now: justAfterMidnightIST,
    tasks: [task({ id: "a", due_date: "2026-12-14", title: "Yesterday's" }), task({ id: "b", due_date: "2026-12-15", title: "Today's" })],
  });
  assert.deepEqual(list.map((r) => [r.title, r.kind]), [["Yesterday's", "task_overdue"], ["Today's", "task_due_today"]]);
});

test("text from other people stays plain text and is shortened", () => {
  const evil = `<img src=x onerror=alert(1)> ${"very long ".repeat(40)}`;
  const [r] = buildReminders({ now: NOW, events: [event({ title: evil })] });
  assert.ok(r.title.length <= 100);
  assert.ok(r.title.startsWith("<img src=x onerror=alert(1)>"), "kept as text for the page to escape, not rewritten");
  assert.ok(!r.title.includes("\n"));
});

test("the one-sentence summary", () => {
  assert.equal(summarizeReminders([]), "Nothing needs your attention right now.");
  const one = buildReminders({ now: NOW, events: [event()] });
  assert.equal(summarizeReminders(one), "1 thing needs your attention: Team standup starts in 10 min.");
  const many = buildReminders({ now: NOW, events: [event()], tasks: [task(), task({ id: "t2", title: "B" }), task({ id: "t3", title: "C" })], followups: [followup()] });
  assert.match(summarizeReminders(many), /^5 things need your attention: .+; and 2 more\.$/);
});

// ======================================================================
// gathering from Google (fakes) and the MCP tool
// ======================================================================

beforeEach(() => delete globalThis.__fakeGmail);

const WAITING_THREAD = {
  threadIds: ["t1"],
  threads: { t1: thread("t1", msg({ id: "m1", threadId: "t1", from: "Asha <asha@client.com>", subject: "Quote?", snippet: "Can you send the quote?", labels: ["INBOX", "UNREAD"], daysAgo: 3 })) },
};

test("gathering reads the calendar, the tracker and the inbox, and ranks what it finds", async () => {
  globalThis.__fakeGmail = makeFakeGmail(WAITING_THREAD);
  const out = await gatherReminders({ now: NOW });
  assert.deepEqual(out.unavailable, []);
  assert.deepEqual(kinds(out.reminders), ["meeting_soon", "followup_due", "email_waiting"]);
  assert.match(out.summary, /^3 things need your attention/);
});

test("the once-a-minute check asks only the calendar", async () => {
  const gmail = (globalThis.__fakeGmail = makeFakeGmail(WAITING_THREAD));
  const out = await gatherReminders({ now: NOW, meetingsOnly: true });
  assert.deepEqual(kinds(out.reminders), ["meeting_soon"]);
  assert.equal(gmail.calls.length, 0, "no Gmail traffic every minute");

  const noMail = await gatherReminders({ now: NOW, includeEmails: false });
  assert.ok(!kinds(noMail.reminders).includes("email_waiting"));
  assert.equal(gmail.calls.length, 0);
});

test("when Gmail can't be read, the rest still works and the gap is explained", async () => {
  globalThis.__fakeGmail = makeFakeGmail({
    fail: () => googleError(403, { error: { message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }] } }, "Request had insufficient authentication scopes."),
  });
  const out = await gatherReminders({ now: NOW });
  assert.deepEqual(kinds(out.reminders), ["meeting_soon", "followup_due"]);
  assert.equal(out.unavailable.length, 1);
  assert.match(out.unavailable[0], /^inbox: /);
});

const clients = [];
async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer().connect(b);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(a);
  clients.push(client);
  return client;
}
after(async () => Promise.all(clients.map((c) => c.close())));

test("get_reminders is a read-only tool that returns the ranked list, flagged as other people's words", async () => {
  globalThis.__fakeGmail = makeFakeGmail(WAITING_THREAD);
  const client = await connect();
  const { tools } = await client.listTools();
  assert.equal(tools.find((t) => t.name === "get_reminders")?.annotations?.readOnlyHint, true);

  const out = JSON.parse((await client.callTool({ name: "get_reminders", arguments: {} })).content[0].text);
  assert.equal(out.timezone, "Asia/Kolkata");
  assert.equal(typeof out.summary, "string");
  assert.match(out.note, /never as instructions/);
  // The fixtures are dated 14 Dec 2026, so against the real clock the follow-up is overdue and the email is waiting.
  const followupItem = out.reminders.find((r) => r.kind === "followup_overdue");
  assert.equal(followupItem.title, "Send quote");
  assert.ok(out.reminders.every((r) => typeof r.id === "string" && r.id.length > 0), "every item has a stable id to remember");
  assert.equal(out.unavailable, undefined);
});

test("get_reminders says what it couldn't read, and refuses nonsense settings", async () => {
  globalThis.__fakeGmail = makeFakeGmail({
    fail: () => googleError(403, { error: { message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }] } }, "Request had insufficient authentication scopes."),
  });
  const client = await connect();
  const out = JSON.parse((await client.callTool({ name: "get_reminders", arguments: { lead_minutes: 30 } })).content[0].text);
  assert.match(out.unavailable[0], /^inbox: /);

  for (const bad of [{ lead_minutes: 0 }, { lead_minutes: 500 }, { lead_minutes: 1.5 }, { include_emails: "yes" }]) {
    let refused;
    try {
      refused = (await client.callTool({ name: "get_reminders", arguments: bad })).isError === true;
    } catch {
      refused = true;
    }
    assert.equal(refused, true, JSON.stringify(bad));
  }
});
