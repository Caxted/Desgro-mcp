// The pure building blocks of Phase 2 (no Google, no network): approval links, spreadsheet addressing,
// email building, time parsing. These are the rules that keep an edit safe.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_NEXT_CHARS, OAUTH_TX_COOKIE, newPkce, newState, sanitizeNext, signToken, verifyToken } from "../src/lib/session.ts";
import {
  MAX_TOKEN_CHARS,
  claimProposal,
  createProposalToken,
  isProposalClaimed,
  readProposalToken,
  releaseProposal,
} from "../src/lib/proposals.ts";
import { ProposalError } from "../src/lib/edits/errors.ts";
import {
  cellText,
  colToNumber,
  formatRange,
  hashCells,
  normalizeCells,
  numberToCol,
  padToRect,
  parseBoundedRange,
  quoteTab,
  splitTab,
} from "../src/lib/edits/a1.ts";
import { assertAddress, buildMessage, encodeHeaderText, toRaw } from "../src/lib/edits/mime.ts";
import { parseWhen, toIstString, whenText } from "../src/lib/edits/times.ts";
import { appOrigin, approvalUrl } from "../src/lib/origin.ts";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";

const SECRET = "s".repeat(40);
const NOW = Date.parse("2026-12-14T10:00:00+05:30");
const CAL = { kind: "calendar_delete", eventId: "evt1", baseline: '"v1"', notify: false };

beforeEach(() => setStoreForTests(createMemoryStore()));

// ---------- approval links ----------

test("an approval link round-trips and carries a 30-minute expiry", () => {
  const token = createProposalToken(CAL, SECRET, NOW);
  const got = readProposalToken(token, SECRET, NOW + 60_000);
  assert.equal(got.kind, "calendar_delete");
  assert.equal(got.eventId, "evt1");
  assert.equal(got.exp - got.iat, 30 * 60);
  assert.match(got.jti, /^[A-Za-z0-9_-]{16}$/);
});

test("a link stops working after 30 minutes, and with the wrong secret, and when tampered with", () => {
  const token = createProposalToken(CAL, SECRET, NOW);
  assert.ok(readProposalToken(token, SECRET, NOW + 29 * 60_000));
  assert.equal(readProposalToken(token, SECRET, NOW + 31 * 60_000), null);
  assert.equal(readProposalToken(token, "x".repeat(40), NOW), null);
  assert.equal(readProposalToken(token, null, NOW), null);
  const [body, sig] = token.split(".");
  assert.equal(readProposalToken(`${body.slice(0, -2)}AA.${sig}`, SECRET, NOW), null);
  assert.equal(readProposalToken(`${body}.${sig.slice(0, -2)}AA`, SECRET, NOW), null);
  assert.equal(readProposalToken("", SECRET, NOW), null);
  assert.equal(readProposalToken("garbage", SECRET, NOW), null);
});

test("a sign-in cookie can never be used as an approval link, or the other way round", () => {
  const session = signToken("session", { sub: "1", email: "me@example.com", name: "Me" }, SECRET, 600, NOW);
  assert.equal(readProposalToken(session, SECRET, NOW), null);
  const proposal = createProposalToken(CAL, SECRET, NOW);
  assert.equal(verifyToken("session", proposal, SECRET, NOW), null);
  assert.equal(verifyToken("oauth-tx", proposal, SECRET, NOW), null);
});

test("a validly signed token with an unknown kind or version is refused", () => {
  const odd = signToken("proposal", { v: 1, jti: "abc", kind: "send_email", to: "x@y.z" }, SECRET, 600, NOW);
  assert.equal(readProposalToken(odd, SECRET, NOW), null);
  const old = signToken("proposal", { v: 2, jti: "abc", ...CAL }, SECRET, 600, NOW);
  assert.equal(readProposalToken(old, SECRET, NOW), null);
  const noId = signToken("proposal", { v: 1, ...CAL }, SECRET, 600, NOW);
  assert.equal(readProposalToken(noId, SECRET, NOW), null);
});

test("links are compressed, and a change too big for a link is refused with advice", () => {
  const long = Array.from({ length: 40 }, (_, i) => [`Task number ${i}`, "medium", "2026-12-15", "Brightside"]);
  const token = createProposalToken({ kind: "sheet_append", spreadsheetId: "x".repeat(44), tab: "Tasks", values: long, formulas: false }, SECRET, NOW);
  assert.ok(token.length < JSON.stringify(long).length, "compression should beat the raw JSON size");
  assert.ok(token.length <= MAX_TOKEN_CHARS);

  // Incompressible content (random text) is what finally trips the size limit.
  const random = Array.from({ length: 6 }, () => [Buffer.from(Array.from({ length: 1500 }, () => Math.floor(Math.random() * 256))).toString("base64")]);
  assert.throws(
    () => createProposalToken({ kind: "sheet_append", spreadsheetId: "x".repeat(44), tab: "Tasks", values: random, formulas: false }, SECRET, NOW),
    (e) => e instanceof ProposalError && /too large/.test(e.message)
  );
});

test("the biggest link we hand out still survives a sign-in round trip (the sign-in cookie must stay under ~4 KB)", () => {
  // Worst case: random bytes don't compress, so the token fills the cap.
  const filler = Buffer.from(Array.from({ length: 1700 }, () => Math.floor(Math.random() * 256))).toString("base64");
  let biggest = "";
  for (let n = 100; n <= filler.length; n += 100) {
    try {
      biggest = createProposalToken({ kind: "email_draft", to: ["a@example.com"], cc: [], subject: "Hi", body: filler.slice(0, n) }, SECRET, NOW);
    } catch {
      break;
    }
  }
  assert.ok(biggest.length > MAX_TOKEN_CHARS - 300, "the test should have come close to the cap");

  const next = `/approve?t=${biggest}`;
  assert.equal(sanitizeNext(next), next, "a link we issued must be accepted as a sign-in destination");
  assert.ok(next.length <= MAX_NEXT_CHARS);

  // The cookie that carries it through Google's sign-in page, measured as the browser would see it.
  const cookie = signToken("oauth-tx", { state: newState(), verifier: newPkce().verifier, mode: "login", next }, SECRET, 600, NOW);
  const header = `${OAUTH_TX_COOKIE}=${encodeURIComponent(cookie)}; Path=/api/auth/google; Max-Age=600; HttpOnly; SameSite=Lax; Secure`;
  assert.ok(header.length < 3900, `sign-in cookie would be ${header.length} bytes`);

  // Anything longer is dropped (back to "/") instead of producing a cookie the browser would silently refuse.
  assert.equal(sanitizeNext(`/approve?t=${"a".repeat(MAX_NEXT_CHARS)}`), "/");
});

test("a link works once: claim, replay refused, release after a failure, expiry cleans up", async () => {
  let clock = NOW;
  setStoreForTests(createMemoryStore(() => clock));
  assert.equal(await claimProposal("j1", NOW + 1000, NOW), true);
  assert.equal(await isProposalClaimed("j1"), true);
  assert.equal(await claimProposal("j1", NOW + 1000, NOW), false, "second use is refused");
  await releaseProposal("j1");
  assert.equal(await isProposalClaimed("j1"), false);
  assert.equal(await claimProposal("j1", NOW + 1000, NOW), true, "released after a failure where nothing was written");
  assert.equal(await claimProposal("j2", NOW + 5000, NOW), true, "other links are unaffected");
  clock = NOW + 1000 + 61_000; // the link would have expired a minute ago, so the store forgets it by itself
  assert.equal(await isProposalClaimed("j1"), false);
  assert.equal(await isProposalClaimed("j2"), true, "a link that has not expired yet is still remembered");
});

test("the approval address comes from configuration, never from a request", () => {
  assert.equal(appOrigin("https://tracker.example.com/api/auth/google/callback"), "https://tracker.example.com");
  assert.equal(appOrigin(undefined), "http://localhost:3000");
  assert.equal(appOrigin("not a url"), "http://localhost:3000");
  assert.equal(approvalUrl("a.b-c_d", "https://x.example"), "https://x.example/approve?t=a.b-c_d");
});

// ---------- spreadsheet addressing ----------

test("column letters and numbers convert both ways", () => {
  for (const [s, n] of [["A", 1], ["Z", 26], ["AA", 27], ["AZ", 52], ["ZZ", 702], ["AAA", 703], ["ZZZ", 18278]]) {
    assert.equal(colToNumber(s), n);
    assert.equal(numberToCol(n), s);
  }
});

test("a write range must name its tab and be an exact block", () => {
  assert.deepEqual(parseBoundedRange("Tasks!A2:C4"), { tab: "Tasks", c1: 1, r1: 2, c2: 3, r2: 4 });
  assert.deepEqual(parseBoundedRange("Tasks!B3"), { tab: "Tasks", c1: 2, r1: 3, c2: 2, r2: 3 });
  assert.deepEqual(parseBoundedRange("'My Tab'!C4:A2"), { tab: "My Tab", c1: 1, r1: 2, c2: 3, r2: 4 }, "reversed corners are fixed");
  assert.deepEqual(parseBoundedRange("'Bob''s'!A1"), { tab: "Bob's", c1: 1, r1: 1, c2: 1, r2: 1 });
  for (const bad of ["A2:C4", "Tasks!A:C", "Tasks!2:4", "Tasks!A2:", "Tasks!A2:C4:D5", "Tasks!", "Tasks!ZZZZ1", "Tasks!A0", "", "'Tasks!A1", "Tasks!A1\n:B2", "Ta\nsks!A1"]) {
    assert.throws(() => parseBoundedRange(bad), ProposalError, JSON.stringify(bad));
  }
});

test("ranges are written back the way Google wants them", () => {
  const r = parseBoundedRange("'My Tab'!A2:C4");
  assert.equal(formatRange(r), "'My Tab'!A2:C4");
  assert.equal(formatRange(parseBoundedRange("Tasks!A2:C4")), "Tasks!A2:C4");
  assert.equal(formatRange(parseBoundedRange("Tasks!A2:C4"), true), "'Tasks'!A2:C4", "always quoted for Google");
  assert.equal(formatRange(parseBoundedRange("Q1!B2")), "'Q1'!B2", "a tab named like a cell is quoted so it can't be misread");
  assert.equal(quoteTab("Bob's"), "'Bob''s'");
  assert.deepEqual(splitTab("Tasks!A1"), { tab: "Tasks", ref: "A1" });
  assert.deepEqual(splitTab("A1"), { tab: null, ref: "A1" });
});

test("cell values are checked: same width, limited size, simple types, numbers stay numbers", () => {
  assert.deepEqual(normalizeCells([["a", 1, true, null]]), [["a", 1, true, ""]]);
  assert.throws(() => normalizeCells([]), ProposalError);
  assert.throws(() => normalizeCells([[]]), ProposalError);
  assert.throws(() => normalizeCells([["a", "b"], ["c"]]), /same number of cells/);
  assert.throws(() => normalizeCells([[{ evil: 1 }]]), /text, numbers or true\/false/);
  assert.throws(() => normalizeCells([[NaN]]), ProposalError);
  assert.throws(() => normalizeCells([["x".repeat(5001)]]), ProposalError);
  assert.throws(() => normalizeCells(Array.from({ length: 501 }, () => ["a"])), /limit is 500/);
  assert.equal(normalizeCells(Array.from({ length: 500 }, () => ["a"])).length, 500);
  assert.throws(() => normalizeCells("not rows"), ProposalError);
});

test("cell fingerprints change when anything inside changes, and padding matches Google's trimmed answers", () => {
  const a = padToRect([["x"], []], 2, 3);
  assert.deepEqual(a, [["x", "", ""], ["", "", ""]]);
  assert.equal(hashCells(a), hashCells(padToRect([["x", ""]], 2, 3)));
  assert.notEqual(hashCells(a), hashCells(padToRect([["x", "", "y"]], 2, 3)));
  assert.equal(cellText(null), "");
  assert.equal(cellText(5), "5");
});

// ---------- email building ----------

test("addresses must be plain: no display names, no commas, no line breaks", () => {
  assert.equal(assertAddress(" asha@example.com "), "asha@example.com");
  for (const bad of ["Asha <asha@example.com>", "a@b", "a b@example.com", "a@example.com\nBcc: x@evil.com", "a@example.com,b@example.com", "", "@example.com", `${"a".repeat(250)}@example.com`]) {
    assert.throws(() => assertAddress(bad), ProposalError, JSON.stringify(bad));
  }
});

test("a subject or address can never smuggle in an extra header", () => {
  const base = { to: ["a@example.com"], cc: [], subject: "Hi", body: "x" };
  assert.throws(() => buildMessage({ ...base, subject: "Hi\r\nBcc: evil@example.com" }), /line breaks/);
  assert.throws(() => buildMessage({ ...base, subject: "Hi\nBcc: evil@example.com" }), /line breaks/);
  assert.throws(() => buildMessage({ ...base, to: ["a@example.com\r\nBcc: evil@example.com"] }), ProposalError);
  assert.throws(() => buildMessage({ ...base, inReplyTo: "<a@b>\r\nBcc: evil@example.com" }), /line breaks/);
  assert.throws(() => buildMessage({ ...base, to: [] }), /at least one recipient/);
});

test("the message has the right headers and never a From or Bcc", () => {
  const msg = buildMessage({ to: ["a@example.com", "b@example.com"], cc: ["c@example.com"], subject: "Quote", body: "Hello\nWorld", inReplyTo: "<m1@mail.example>", references: "<m0@mail.example> <m1@mail.example>" });
  const [head, body] = msg.split("\r\n\r\n");
  assert.match(head, /^To: a@example.com, b@example.com\r\nCc: c@example.com\r\nSubject: Quote\r\nIn-Reply-To: <m1@mail.example>\r\nReferences: <m0@mail.example> <m1@mail.example>\r\n/);
  assert.match(head, /MIME-Version: 1.0/);
  assert.match(head, /Content-Type: text\/plain; charset="UTF-8"/);
  assert.match(head, /Content-Transfer-Encoding: base64/);
  assert.doesNotMatch(head, /^(From|Bcc):/im);
  assert.equal(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), "Hello\r\nWorld", "body is base64 with CRLF line breaks");
  assert.ok(!msg.includes("Hello\nWorld"), "the body text itself never appears in the headers section");
});

test("non-English subjects are encoded for mail software, in short words", () => {
  assert.equal(encodeHeaderText("Plain subject"), "Plain subject");
  const enc = encodeHeaderText("Namaste, മലയാളം 你好 — quote for the Diwali campaign");
  const words = enc.split("\r\n ");
  assert.ok(words.length > 1);
  for (const w of words) {
    assert.match(w, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    assert.ok(w.length <= 75, "each encoded word must fit on a header line");
  }
  const decoded = words.map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8")).join("");
  assert.equal(decoded, "Namaste, മലയാളം 你好 — quote for the Diwali campaign");
  assert.match(toRaw("To: a@b.co\r\n\r\nx"), /^[A-Za-z0-9_-]+$/, "raw is base64url (no padding, no + or /)");
});

// ---------- times ----------

test("times without an offset mean India time; impossible dates are refused", () => {
  assert.equal(parseWhen("2026-12-15T15:00:00"), Date.parse("2026-12-15T15:00:00+05:30"));
  assert.equal(parseWhen("2026-12-15T15:00"), Date.parse("2026-12-15T15:00:00+05:30"));
  assert.equal(parseWhen("2026-12-15T15:00:00Z"), Date.parse("2026-12-15T15:00:00Z"));
  assert.equal(parseWhen("2026-12-15T15:00:00+0530"), Date.parse("2026-12-15T15:00:00+05:30"));
  for (const bad of ["2026-02-31T10:00:00", "2026-13-01T10:00:00", "2026-12-15T25:00:00", "2026-12-15", "tomorrow at 3", "", "2026-12-15T10:61:00"]) {
    assert.equal(parseWhen(bad), null, bad);
  }
  assert.equal(toIstString(Date.parse("2026-12-15T09:30:00Z")), "2026-12-15T15:00:00+05:30");
  assert.equal(toIstString(Date.parse("2026-12-14T19:00:00Z")), "2026-12-15T00:30:00+05:30", "rolls over to the next day in India");
});

test("an event's time reads like a person would say it", () => {
  assert.match(whenText("2026-12-14T10:00:00+05:30", "2026-12-14T10:30:00+05:30"), /^Mon 14 Dec · 10:00 – 10:30 AM$/);
  assert.match(whenText("2026-12-14T22:00:00+05:30", "2026-12-15T01:00:00+05:30"), /^Mon 14 Dec 10:00 PM to Tue 15 Dec 1:00 AM$/);
  assert.equal(whenText("2026-12-14", "2026-12-15"), "Mon 14 Dec (all day)");
  assert.equal(whenText("2026-12-14", "2026-12-17"), "Mon 14 Dec to Wed 16 Dec (all day)");
  assert.equal(whenText("", ""), "");
});

// ---------- the promise: mail is sent from one place, and only the in-app chat can reach it ----------

test("only gmail-send.ts sends email, and nothing deletes or relabels it", () => {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
  const files = fs.readdirSync(src, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f));
  assert.ok(files.length > 50, "the whole app is checked");
  const using = { send: [], tool: [] };
  for (const file of files) {
    const code = fs.readFileSync(path.join(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    if (/messages\s*\.\s*send\b/.test(code)) using.send.push(file);
    if (/\bregisterSendTool\(server[,)]/.test(code)) using.tool.push(file);
    assert.doesNotMatch(code, /messages\s*\.\s*(insert|import|modify|trash|delete|batchDelete)\b/, `${file} touches existing mail`);
    assert.doesNotMatch(code, /drafts\s*\.\s*(send|delete|update)\b/, `${file} sends, deletes or rewrites a draft`);
  }
  assert.deepEqual(using.send, [path.join("lib", "edits", "gmail-send.ts")]);
  assert.deepEqual(using.tool, [path.join("lib", "mcp-server.ts")]);
});
