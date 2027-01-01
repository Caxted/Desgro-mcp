import { test } from "node:test";
import assert from "node:assert/strict";
import {
  count,
  duration,
  eventPhases,
  firstName,
  greeting,
  initials,
  isOverdue,
  longDate,
  shortDate,
  shortDayTime,
  startTime,
  timeRange,
  waiting,
} from "../src/lib/format.ts";
import { DRAFTS_CONNECT_HREF, problemFrom, problemFromStatus } from "../src/lib/problems.ts";
import { GoogleConnectionError } from "../src/lib/google-errors.ts";
import { connectedPageHtml } from "../src/lib/connected-page.ts";

// ---------- format ----------

test("firstName and initials cope with real names, emails and nothing at all", () => {
  assert.equal(firstName("Priya Nair"), "Priya");
  assert.equal(firstName("jane.doe@example.com"), "Jane");
  assert.equal(firstName("hello@example.com"), "Hello");
  assert.equal(firstName(""), "there");
  assert.equal(firstName(null), "there");
  assert.equal(initials("Priya Nair"), "PN");
  assert.equal(initials("Madonna"), "M");
  assert.equal(initials("a@example.com"), "A");
  assert.equal(initials(undefined), "?");
});

test("the greeting follows India time, not the server's clock", () => {
  assert.equal(greeting(new Date("2026-12-14T03:30:00Z")), "Good morning"); // 09:00 IST
  assert.equal(greeting(new Date("2026-12-14T07:30:00Z")), "Good afternoon"); // 13:00 IST
  assert.equal(greeting(new Date("2026-12-14T13:00:00Z")), "Good evening"); // 18:30 IST
  assert.equal(greeting(new Date("2026-12-13T18:30:00Z")), "Good morning"); // 00:00 IST, not "evening"
});

test("longDate reads like a sentence", () => {
  assert.match(longDate(new Date("2026-12-14T07:00:00Z")), /^Monday,? 14 December$/);
});

test("startTime and duration describe an event in plain words", () => {
  assert.equal(startTime("2026-12-14T10:00:00+05:30"), "10:00 AM");
  assert.equal(startTime("2026-12-14T17:05:00+05:30"), "5:05 PM");
  assert.equal(startTime("2026-12-14"), "All day");
  assert.equal(shortDayTime("2026-12-14T10:00:00+05:30"), "Mon 14 Dec · 10:00 AM");
  assert.equal(shortDayTime(""), "");
  assert.equal(shortDayTime("not a date"), "");
  assert.equal(startTime(""), "");

  const at = (t) => `2026-12-14T${t}:00+05:30`;
  assert.equal(duration(at("10:00"), at("10:30")), "30 min");
  assert.equal(duration(at("10:00"), at("11:00")), "1 hr");
  assert.equal(duration(at("17:00"), at("18:30")), "1 hr 30 min");
  assert.equal(duration(at("10:00"), at("10:00")), "");
  assert.equal(duration(at("10:00"), at("09:00")), "");
  assert.equal(duration("2026-12-14", "2026-12-15"), "");
  assert.equal(duration("2026-12-14T00:00:00+05:30", "2026-12-16T00:00:00+05:30"), "2 days");
  assert.equal(duration("not a date", "also not"), "");
});

test("timeRange collapses a shared AM/PM and handles all-day events", () => {
  const at = (t) => `2026-12-14T${t}:00+05:30`;
  assert.equal(timeRange(at("10:00"), at("10:30")), "10:00 – 10:30 AM");
  assert.equal(timeRange(at("11:30"), at("12:15")), "11:30 AM – 12:15 PM");
  assert.equal(timeRange(at("09:00"), at("09:00")), "9:00 AM");
  assert.equal(timeRange("2026-12-14", "2026-12-15"), "All day");
  assert.equal(timeRange(""), "");
});

test("eventPhases marks what is on now and what is next", () => {
  const at = (t) => `2026-12-14T${t}:00+05:30`;
  const events = [
    { start: "2026-12-14", end: "2026-12-15", all_day: true },
    { start: at("10:00"), end: at("10:30"), all_day: false },
    { start: at("14:30"), end: at("15:15"), all_day: false },
    { start: at("17:00"), end: at("18:30"), all_day: false },
  ];
  assert.deepEqual(eventPhases(events, new Date(at("10:15"))), ["", "now", "next", ""]);
  assert.deepEqual(eventPhases(events, new Date(at("11:00"))), ["", "", "next", ""]);
  assert.deepEqual(eventPhases(events, new Date(at("19:00"))), ["", "", "", ""]);
  assert.deepEqual(eventPhases(events, new Date(at("08:00"))), ["", "next", "", ""]);
});

test("small formatters", () => {
  assert.equal(shortDate("2026-12-15"), "15 Dec");
  assert.equal(shortDate("someday"), "someday");
  assert.equal(isOverdue("2026-12-13", "2026-12-14"), true);
  assert.equal(isOverdue("2026-12-14", "2026-12-14"), false);
  assert.equal(isOverdue("", "2026-12-14"), false);
  assert.equal(waiting(0), "today");
  assert.equal(waiting(1), "1 day");
  assert.equal(waiting(5), "5 days");
  assert.equal(count(1, "event"), "1 event");
  assert.equal(count(2, "event"), "2 events");
  assert.equal(count(1500, "email"), "1,500 emails");
  assert.equal(count(2, "open task"), "2 open tasks");
});

// ---------- friendly problems ----------

const ENV_NAME = /\b[A-Z]{3,}_[A-Z0-9_]{3,}\b/; // anything shaped like GOOGLE_SHEET_ID

test("a missing sheet id becomes the friendly 'set up your tracker' card, with no setting names", () => {
  const p = problemFrom(new Error("GOOGLE_SHEET_ID is not set yet. Run the setup first."), "tracker");
  assert.equal(p.kind, "tracker");
  assert.equal(p.action?.href, "/setup#tracker");
  assert.doesNotMatch(`${p.title} ${p.body}`, ENV_NAME);
});

test("every connection problem has plain words and a way forward", () => {
  const cases = [
    ["not_connected", "calendar"],
    ["expired", "inbox"],
    ["scope_missing", "calendar"],
    ["scope_missing", "drafts"],
    ["api_disabled", "calendar"],
    ["other", "inbox"],
  ];
  for (const [code, area] of cases) {
    const p = problemFrom(new GoogleConnectionError(code, `${code} happened`), area);
    assert.ok(p.title.length > 0 && p.body.length > 0, code);
    assert.doesNotMatch(`${p.title} ${p.body}`, ENV_NAME, `${code}/${area} shows a setting name`);
    if (code !== "other") assert.ok(p.action, `${code} should offer a button`);
  }
});

test("a missing drafts permission points at the opt-in link, other areas at setup", () => {
  const drafts = problemFrom(new GoogleConnectionError("scope_missing", "x"), "drafts");
  assert.equal(drafts.action?.href, DRAFTS_CONNECT_HREF);
  assert.match(DRAFTS_CONNECT_HREF, /extras=drafts/);
  assert.equal(problemFrom(new GoogleConnectionError("scope_missing", "x"), "calendar").action?.href, "/setup");
});

test("'API is off' links to Google's own console only, never to a URL planted in the text", () => {
  const good = problemFrom(
    new GoogleConnectionError("api_disabled", "Enable it: https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview?project=1 then retry"),
    "calendar"
  );
  assert.equal(good.action?.external, true);
  assert.match(good.action?.href ?? "", /^https:\/\/console\.developers\.google\.com\//);

  const planted = problemFrom(new GoogleConnectionError("api_disabled", "Go to https://evil.example/phish now"), "calendar");
  assert.match(planted.action?.href ?? "", /^https:\/\/console\.cloud\.google\.com\//);
  // The raw text may appear under "Show details", but only as plain text, never as the button's link.
  assert.doesNotMatch(planted.action?.href ?? "", /evil\.example/);
});

test("unexpected errors are generic on top and keep only a short technical detail underneath", () => {
  const p = problemFrom(new Error("x".repeat(2000)), "inbox");
  assert.equal(p.kind, "other");
  assert.equal(p.tone, "bad");
  assert.ok((p.details ?? "").length <= 400);
  assert.doesNotMatch(`${p.title} ${p.body}`, /x{20}/);
});

test("the connection check maps to the same friendly cards", () => {
  assert.equal(problemFromStatus({ state: "not_configured", message: "m" }).kind, "not_connected");
  assert.equal(problemFromStatus({ state: "expired", message: "m" }).kind, "expired");
  const other = problemFromStatus({ state: "error", message: "network down" });
  assert.equal(other.kind, "other");
  assert.equal(other.details, "network down");
});

// ---------- the "Google connected" page ----------

const G = "https://www.googleapis.com/auth";
const CORE = `openid email ${G}/spreadsheets ${G}/drive.metadata.readonly ${G}/calendar ${G}/gmail.readonly`;

test("connected page: shows the code (escaped), a Copy button and plain steps", () => {
  const html = connectedPageHtml("1//abc<script>alert(1)</script>&x", CORE);
  assert.match(html, /Google connected/);
  assert.match(html, /id="copy"/);
  assert.ok(html.includes("1//abc&lt;script&gt;alert(1)&lt;/script&gt;&amp;x"));
  assert.ok(!html.includes("<script>alert(1)"));
  assert.match(html, /GOOGLE_REFRESH_TOKEN=/);
  assert.doesNotMatch(html, /weren't ticked/);
  assert.doesNotMatch(html, /Gmail drafts/); // never asked for, so not mentioned
  assert.doesNotMatch(html, /restart the dev server/i);
});

test("connected page: drafts are listed only when they were allowed", () => {
  assert.match(connectedPageHtml("1//t", `${CORE} ${G}/gmail.compose`), /Gmail drafts/);
});

test("connected page: a core permission left unticked is called out; a skipped optional one is not", () => {
  const missingSheets = connectedPageHtml("1//t", `openid email ${G}/calendar ${G}/gmail.readonly`);
  assert.match(missingSheets, /weren't ticked/);
  assert.match(missingSheets, /not allowed/);
  assert.doesNotMatch(connectedPageHtml("1//t", CORE), /weren't ticked/);
});

test("connected page: without a code it explains and links back to setup", () => {
  const html = connectedPageHtml(null, CORE);
  assert.match(html, /didn't give a code/);
  assert.match(html, /href="\/setup"/);
  assert.doesNotMatch(html, /id="copy"/);
});
