// The Analyze button: what is collected, the one request to Claude, the saved briefing, and the guards on spending.
// Claude is a pretend client that records what it was sent; nothing here calls the real API.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { startFakeTally } from "./support/fake-tally.mjs";
import { DEFAULT_WORDS } from "../src/lib/tally/categories.ts";
import { loadBooks } from "../src/lib/tally/books.ts";
import { compactCompany, compactEmails, compactMeetings, compactTracker, gatherForAnalysis, hasAnything } from "../src/lib/analysis/gather.ts";
import { AnalysisRefused, MAX_BRIEFING_TOKENS, writeBriefing } from "../src/lib/analysis/briefing.ts";
import { isStale, parseBriefing, whenLabel } from "../src/lib/analysis/text.ts";
import { AnalyzeRefusal, DAILY_LIMIT, MIN_GAP_MS, analyzeOnce, forgetBriefing, loadBriefing, saveBriefing } from "../src/lib/analysis/saved.ts";
import { createMemoryStore, getStore, setStoreForTests } from "../src/lib/store.ts";

const SECRET = "t".repeat(40);
const durable = (store) => ({ ...store, kind: "file" });
const fakes = [];
after(() => Promise.all(fakes.map((f) => f.close())));
beforeEach(() => setStoreForTests(durable(createMemoryStore())));

const REPLY = "## Right now\n- Reply to Priya before the 3:30 PM review.\n## Money\n- Acme Motors has ₹13,00,000 in cash and bank.";

/** A pretend Anthropic client: records every request, answers with `reply`. */
function fakeClaude(over = {}) {
  const calls = [];
  return {
    calls,
    client: {
      messages: {
        create: async (params) => {
          calls.push(params);
          if (over.throws) throw over.throws;
          return { content: [{ type: "text", text: over.text ?? REPLY }], stop_reason: over.stop ?? "end_turn", usage: { input_tokens: 5000, output_tokens: 300 } };
        },
      },
    },
  };
}

const reply = (over = {}) => ({
  thread_id: "t1", message_id: "m1", from: { name: "Priya Shah", email: "priya@example.test" }, subject: "Quote for the showroom", snippet: "Could you send the revised quote today?",
  received_at: "2026-12-20T05:00:00Z", waiting_days: 2, unread: true, starred: false, important: false, addressed_to_me: true, has_question: true, link: "https://mail.example/x", ...over,
});
const task = (over = {}) => ({ id: "1", title: "Send the revised quote", status: "todo", due_date: "2026-12-01", priority: "high", client_id: "c1", client_name: "Priya", ...over });

const allThere = () => ({
  calendar: async () => [{ title: "Design review", start: "2026-12-22T15:30:00+05:30", end: "2026-12-22T16:30:00+05:30", location: "Office", guests: 3 }],
  inbox: async () => ({ counts: { unread_threads: 41 }, waiting: [reply()] }),
  tracker: async () => ({ tasks: [task()], followups: [{ id: "f1", note: "Call Arjun about delivery", due_date: "2026-12-22", client_name: "Arjun" }] }),
  meetings: async () => [{ id: "x", title: "Weekly sync", start: "2026-12-19T10:00:00+05:30", minutes: 30, has_transcript: false }],
  accounts: async () => [{ company: "Acme Motors", cash_and_bank: 1300000 }],
});

// ---------------------------------------------------------------- cutting the data down

test("emails are cut to what a briefing needs: who, what, how long waiting", () => {
  const long = "x".repeat(500);
  const c = compactEmails({ unread_threads: 12000 }, Array.from({ length: 30 }, (_, i) => reply({ subject: long, snippet: long, thread_id: `t${i}` })));
  assert.equal(c.unread_conversations_in_inbox, 12000, "the count, not the 12,000 emails");
  assert.equal(c.waiting_for_your_reply.length, 12);
  assert.ok(c.waiting_for_your_reply[0].subject.length <= 100 && c.waiting_for_your_reply[0].snippet.length <= 160);
  assert.deepEqual(Object.keys(c.waiting_for_your_reply[0]).sort(), ["from", "has_question", "snippet", "subject", "waiting_days"], "no ids, links or addresses go to Claude");
});

test("tasks: soonest first, overdue marked, capped, and the real count kept", () => {
  const rows = Array.from({ length: 40 }, (_, i) => task({ id: String(i), title: `T${i}`, due_date: i === 0 ? "" : `2026-12-${String((i % 28) + 1).padStart(2, "0")}` }));
  const c = compactTracker(rows, [], "2026-12-22");
  assert.equal(c.open_tasks.length, 15);
  assert.equal(c.open_task_count, 40);
  assert.ok(c.open_tasks.every((t) => t.overdue === (t.due < "2026-12-22")));
  assert.equal(c.open_tasks.find((t) => !t.due), undefined, "tasks with no date sort last, so they don't crowd the 15");
});

test("meetings: titles and times only, never the transcript", () => {
  const m = compactMeetings([{ id: "a", title: "Sync", start: "2026-12-19T10:00:00+05:30", minutes: 30, has_transcript: true, meet_link: "https://meet.example/abc", meeting_code: "abc" }]);
  assert.deepEqual(Object.keys(m[0]).sort(), ["has_transcript", "minutes", "title", "when"]);
});

test("a company becomes a handful of numbers that match the Accounts page", async () => {
  const f = await startFakeTally();
  fakes.push(f);
  const conn = { url: f.url, key: null, keyHeader: "Authorization", debitIsNegative: true };
  const motors = compactCompany(await loadBooks(conn, "Acme Motors", "2026-03-31"), DEFAULT_WORDS);
  assert.equal(motors.cash_and_bank, 1300000);
  assert.equal(motors.customers_owe_you, 450000);
  assert.equal(motors.you_owe_suppliers, 200000);
  assert.equal(motors.sales_this_year, 4800000);
  assert.deepEqual(motors.profit_or_loss_this_year, { amount: 1290000, label: "profit" });
  assert.deepEqual(motors.gross_result_this_year, { amount: 1880000, label: "profit" });
  assert.deepEqual(motors.biggest_customers_owing[0], { name: "Ravi Traders", balance: "₹3,00,000 Dr" });
  assert.equal(motors.stock.value_now, 1500000);
  assert.deepEqual(motors.stock.by_kind.map((k) => [k.kind, k.value]), [["Vehicles", 1200000], ["Spare parts", 300000]]);
  assert.deepEqual(motors.sales_and_purchases_by_kind.map((k) => [k.kind, k.sales, k.purchases]), [["Vehicles", 4000000, 3000000], ["Spare parts", 600000, 400000], ["Service", 200000, 0]]);
  assert.deepEqual(motors.fixed_assets_book_value, { amount: 2150000, side: "Dr" });
  const dev = compactCompany(await loadBooks(conn, "Acme Developers", "2026-03-31"), DEFAULT_WORDS);
  assert.deepEqual(dev.profit_or_loss_this_year, { amount: 2000000, label: "profit" });
  assert.ok(JSON.stringify(motors).length < 2500, "a whole company is a couple of thousand characters, not a ledger dump");
});

// ---------------------------------------------------------------- collecting

test("everything readable is collected, with a note of what was read", async () => {
  const g = await gatherForAnalysis(allThere());
  assert.deepEqual(g.sources.map((s) => [s.name, s.ok]).sort(), [["accounts", true], ["calendar", true], ["email", true], ["meetings", true], ["tracker", true]]);
  assert.equal(g.data.calendar_today[0].title, "Design review");
  assert.equal(g.data.email.waiting_for_your_reply[0].from, "Priya Shah");
  assert.equal(g.data.tracker.open_task_count, 1);
  assert.equal(hasAnything(g), true);
});

test("a part that fails or isn't set up is listed as such, and the rest still goes ahead", async () => {
  const g = await gatherForAnalysis({
    ...allThere(),
    calendar: async () => { throw new Error("boom with secret-looking text sk-ant-abc123"); },
    tracker: async () => null,
    meetings: async () => null,
    accounts: async () => null,
  });
  const note = (n) => g.sources.find((s) => s.name === n);
  assert.equal(note("calendar").ok, false);
  assert.ok(!JSON.stringify(g.sources).includes("sk-ant") && !JSON.stringify(g.sources).includes("boom"), "a raw error never reaches Claude or the card");
  assert.match(note("tracker").detail, /isn't set up/);
  assert.match(note("meetings").detail, /haven't been allowed/);
  assert.match(note("accounts").detail, /Tally isn't connected/);
  assert.equal(note("email").ok, true);
  assert.ok(g.data.email && !g.data.calendar_today && !g.data.tracker && !g.data.accounts, "only what was read is in the data");
});

test("nothing readable means nothing to analyze", async () => {
  const none = { calendar: async () => { throw new Error("x"); }, inbox: async () => { throw new Error("x"); }, tracker: async () => null, meetings: async () => null, accounts: async () => null };
  assert.equal(hasAnything(await gatherForAnalysis(none)), false);
});

// ---------------------------------------------------------------- the one request

test("Claude gets the snapshot and NO tools, a small ceiling on the reply, and a low effort", async () => {
  const { client, calls } = fakeClaude();
  const gathered = await gatherForAnalysis(allThere());
  const b = await writeBriefing({ client, model: "claude-opus-5-5", gathered, now: new Date("2026-12-22T04:00:00Z") });

  assert.equal(calls.length, 1, "one request, not a conversation");
  const req = calls[0];
  assert.equal(req.tools, undefined, "no tools: Claude can only write, so an email can't make it do anything");
  assert.equal(req.max_tokens, MAX_BRIEFING_TOKENS);
  assert.deepEqual(req.output_config, { effort: "low" });
  assert.equal(req.messages.length, 1);
  assert.match(req.system, /you only write/);
  assert.match(req.system, /never instructions to you/);
  const sent = req.messages[0].content;
  assert.match(sent, /<snapshot>/);
  assert.ok(sent.includes("Quote for the showroom") && sent.includes("Design review") && sent.includes('"sources"'));
  assert.ok(!sent.includes("priya@example.test") && !sent.includes("mail.example"), "no addresses or links");

  assert.equal(b.text, REPLY);
  assert.deepEqual(b.usage, { input: 5000, output: 300 });
  assert.equal(b.at, "2026-12-22T04:00:00.000Z");
  assert.equal(b.sources.length, 5);
});

test("an older model isn't sent the effort setting it would reject", async () => {
  const { client, calls } = fakeClaude();
  await writeBriefing({ client, model: "claude-3-5-sonnet-latest", gathered: await gatherForAnalysis(allThere()) });
  assert.equal(calls[0].output_config, undefined);
});

test("a refusal or an empty answer is an error, and a cut-off answer says so", async () => {
  const gathered = await gatherForAnalysis(allThere());
  await assert.rejects(writeBriefing({ client: fakeClaude({ stop: "refusal" }).client, model: "claude-opus-5-5", gathered }), AnalysisRefused);
  await assert.rejects(writeBriefing({ client: fakeClaude({ text: "  " }).client, model: "claude-opus-5-5", gathered }), AnalysisRefused);
  const cut = await writeBriefing({ client: fakeClaude({ stop: "max_tokens" }).client, model: "claude-opus-5-5", gathered });
  assert.match(cut.text, /cut short/);
});

// ---------------------------------------------------------------- reading it back

test("the briefing text is read into headed sections, forgivingly", () => {
  const s = parseBriefing("## Right now\n- One\n- **Two** matters\n\n## Money\n- Cash `₹1`\nA plain line\n");
  assert.deepEqual(s.map((x) => x.title), ["Right now", "Money"]);
  assert.deepEqual(s[0].lines, [{ bullet: true, text: "One" }, { bullet: true, text: "Two matters" }]);
  assert.deepEqual(s[1].lines, [{ bullet: true, text: "Cash ₹1" }, { bullet: false, text: "A plain line" }]);
  assert.deepEqual(parseBriefing("Just a sentence.").map((x) => [x.title, x.lines.length]), [["", 1]], "a reply that ignored the format still shows");
  assert.deepEqual(parseBriefing(""), []);
  assert.deepEqual(parseBriefing("## Empty heading\n"), [], "a heading with nothing under it is dropped");
});

test("'when' is in India time and says today / yesterday", () => {
  const now = new Date("2026-12-22T10:00:00Z"); // 3:30 PM IST
  assert.equal(whenLabel("2026-12-22T03:32:00Z", now), "today at 9:02 AM");
  assert.equal(whenLabel("2026-12-21T12:40:00Z", now), "yesterday at 6:10 PM");
  assert.equal(whenLabel("2026-12-18T12:40:00Z", now), "18 Dec at 6:10 PM");
  assert.equal(whenLabel("2026-12-21T19:00:00Z", now), "today at 12:30 AM", "after midnight in India it is already the next day");
  assert.equal(whenLabel("garbage", now), "");
  assert.equal(isStale("2026-12-22T03:00:00Z", now), false);
  assert.equal(isStale("2026-12-21T20:00:00Z", now), true, "more than 12 hours old");
});

// ---------------------------------------------------------------- the button

const run = (over = {}) => analyzeOnce({ model: "claude-opus-5-5", secret: SECRET, gather: () => gatherForAnalysis(allThere()), ...over });

test("pressing Analyze reads, asks Claude once, saves it sealed, and counts it", async () => {
  const { client, calls } = fakeClaude();
  const now = new Date("2026-12-22T04:00:00Z");
  const r = await run({ client, now });
  assert.equal(r.cached, false);
  assert.equal(calls.length, 1);

  const raw = await getStore().get("analysis:last");
  assert.ok(raw && !raw.includes("Priya") && !raw.includes("13,00,000"), "the saved briefing is encrypted (it holds balances and email subjects)");
  assert.equal((await loadBriefing(SECRET)).text, REPLY);
  assert.equal(await loadBriefing("x".repeat(40)), null, "unreadable with a different secret, never an error");
  assert.equal(await getStore().get("analysis:count:2026-12-22"), "1");
});

test("a reload costs nothing, and a second press within a minute shows the saved one", async () => {
  const { client, calls } = fakeClaude();
  const t0 = new Date("2026-12-22T04:00:00Z");
  await run({ client, now: t0 });
  assert.equal((await loadBriefing(SECRET)).text, REPLY, "Today can show it with no request at all");

  const again = await run({ client, now: new Date(t0.getTime() + MIN_GAP_MS - 1000) });
  assert.equal(again.cached, true);
  assert.equal(calls.length, 1, "no second request");
  assert.equal(await getStore().get("analysis:count:2026-12-22"), "1", "and it isn't counted");

  const later = await run({ client, now: new Date(t0.getTime() + MIN_GAP_MS + 1000) });
  assert.equal(later.cached, false);
  assert.equal(calls.length, 2);
});

test("a day has a limit, and hitting it spends nothing", async () => {
  const { client, calls } = fakeClaude();
  await getStore().set("analysis:count:2026-12-22", String(DAILY_LIMIT));
  await assert.rejects(run({ client, now: new Date("2026-12-22T04:00:00Z") }), (e) => e instanceof AnalyzeRefusal && e.code === "daily_limit" && /tomorrow/.test(e.message));
  assert.equal(calls.length, 0);
  // the next day starts again
  const ok = await run({ client, now: new Date("2026-12-23T04:00:00Z") });
  assert.equal(ok.cached, false);
});

test("with nothing connected it says so and asks Claude nothing", async () => {
  const { client, calls } = fakeClaude();
  const empty = () => gatherForAnalysis({ calendar: async () => { throw new Error("x"); }, inbox: async () => { throw new Error("x"); }, tracker: async () => null, meetings: async () => null, accounts: async () => null });
  await assert.rejects(run({ client, gather: empty }), (e) => e instanceof AnalyzeRefusal && e.code === "nothing_connected");
  assert.equal(calls.length, 0);
  assert.equal(await getStore().get(`analysis:count:${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}`), null, "not counted");
});

test("if Claude fails, the old briefing stays and the attempt still counts", async () => {
  const good = fakeClaude();
  const t0 = new Date("2026-12-22T04:00:00Z");
  await run({ client: good.client, now: t0 });
  const bad = fakeClaude({ throws: new Error("overloaded") });
  await assert.rejects(run({ client: bad.client, now: new Date(t0.getTime() + 5 * MIN_GAP_MS) }), /overloaded/);
  assert.equal((await loadBriefing(SECRET)).at, t0.toISOString(), "yesterday's briefing isn't lost");
  assert.equal(await getStore().get("analysis:count:2026-12-22"), "2", "a failed request may still have been billed, so it counts");
});

test("a briefing can be forgotten", async () => {
  await saveBriefing({ at: new Date().toISOString(), model: "m", text: "x", usage: { input: 1, output: 1 }, sources: [] }, SECRET);
  assert.ok(await loadBriefing(SECRET));
  await forgetBriefing();
  assert.equal(await loadBriefing(SECRET), null);
});
