import { test } from "node:test";
import assert from "node:assert/strict";
import { GoogleConnectionError, toConnectionError } from "../src/lib/google-errors.ts";
import { CONNECT_SCOPES, LOGIN_SCOPES, SCOPE_GROUPS, connectScopes, groupStatus, missingCore } from "../src/lib/scopes.ts";

/** Mimics the shape of a googleapis (gaxios) HTTP error. */
const gaxios = (status, data, message) => Object.assign(new Error(message), { code: status, response: { status, data } });

test("a missing Google connection is reported as not_connected, in plain words", () => {
  for (const text of ["Google is not connected yet. Open Setup and press \"Connect Google\".", "GOOGLE_REFRESH_TOKEN is not set yet. Visit /setup once"]) {
    const e = toConnectionError(new Error(text), "Gmail");
    assert.equal(e.code, "not_connected");
    assert.match(e.message, /Setup/);
    assert.doesNotMatch(e.message, /GOOGLE_|\.env/);
  }
});

test("invalid_grant (revoked / 7-day Testing expiry) is reported as expired", () => {
  const e = toConnectionError(
    gaxios(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }, "invalid_grant"),
    "Gmail"
  );
  assert.equal(e.code, "expired");
  assert.match(e.message, /Reconnect Google/);
});

test("a 401 is treated as expired", () => {
  assert.equal(toConnectionError(gaxios(401, {}, "Invalid Credentials"), "Gmail").code, "expired");
});

test("a disabled API is reported with the enable link pulled out of Google's message", () => {
  const msg =
    "Gmail API has not been used in project 123456 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=123456 then retry.";
  const e = toConnectionError(
    gaxios(403, { error: { code: 403, message: msg, status: "PERMISSION_DENIED", errors: [{ reason: "accessNotConfigured" }] } }, msg),
    "Gmail"
  );
  assert.equal(e.code, "api_disabled");
  assert.ok(e.message.includes("https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=123456"));
});

test("missing scope is reported as scope_missing", () => {
  const msg = "Request had insufficient authentication scopes.";
  const e = toConnectionError(
    gaxios(403, { error: { message: msg, status: "PERMISSION_DENIED", errors: [{ reason: "insufficientPermissions" }] } }, msg),
    "Gmail"
  );
  assert.equal(e.code, "scope_missing");
});

test("anything else becomes 'other' with a truncated message, and never leaks as undefined", () => {
  const e = toConnectionError(gaxios(500, {}, "x".repeat(1000)), "Gmail");
  assert.equal(e.code, "other");
  assert.ok(e.message.length < 400);
  assert.equal(toConnectionError(undefined, "Gmail").code, "other");
  assert.equal(toConnectionError("just a string", "Gmail").code, "other");
});

test("an existing GoogleConnectionError passes through untouched", () => {
  const original = new GoogleConnectionError("expired", "already friendly");
  assert.equal(toConnectionError(original, "Gmail"), original);
});

test("the HTTP status Google answered with is kept, so callers know whether anything could have been written", () => {
  assert.equal(toConnectionError(gaxios(404, {}, "Not Found"), "Calendar").status, 404);
  assert.equal(toConnectionError(gaxios(500, {}, "boom"), "Calendar").status, 500);
  assert.equal(toConnectionError(gaxios(401, {}, "Invalid Credentials"), "Calendar").status, 401);
  assert.equal(toConnectionError(new Error("socket hang up"), "Calendar").status, undefined);
});

// ---------- scopes ----------

const SENDING_OR_BROAD = /gmail\.(modify|send|insert|settings)|mail\.google\.com/;

test("sign-in asks only for identity; connecting asks for every core feature scope", () => {
  assert.deepEqual(LOGIN_SCOPES, ["openid", "email", "profile"]);
  assert.ok(!LOGIN_SCOPES.some((s) => s.includes("gmail") || s.includes("calendar") || s.includes("spreadsheets")));
  for (const g of SCOPE_GROUPS.filter((x) => !x.optional)) for (const s of g.scopes) assert.ok(CONNECT_SCOPES.includes(s), s);
  assert.ok(CONNECT_SCOPES.includes("openid") && CONNECT_SCOPES.includes("email"));
});

test("optional permissions are never part of the normal connect request", () => {
  const optional = SCOPE_GROUPS.filter((g) => g.optional);
  assert.ok(optional.length >= 1, "there is at least the drafts group");
  for (const g of optional) for (const s of g.scopes) assert.ok(!CONNECT_SCOPES.includes(s), `${s} must be opt-in`);
  assert.deepEqual(connectScopes([]), CONNECT_SCOPES);
});

test("Gmail is read-only by default: no send, modify, compose, insert or settings scope", () => {
  assert.ok(CONNECT_SCOPES.includes("https://www.googleapis.com/auth/gmail.readonly"));
  assert.ok(!CONNECT_SCOPES.some((s) => /gmail\.compose/.test(s) || SENDING_OR_BROAD.test(s)));
});

test("drafts are opt-in: asking for them adds gmail.compose and nothing broader; unknown extras add nothing", () => {
  const withDrafts = connectScopes(["drafts"]);
  assert.ok(withDrafts.includes("https://www.googleapis.com/auth/gmail.compose"));
  assert.ok(withDrafts.includes("https://www.googleapis.com/auth/gmail.readonly"));
  assert.ok(!withDrafts.some((s) => SENDING_OR_BROAD.test(s)));
  assert.deepEqual(connectScopes(["nonsense", "https://www.googleapis.com/auth/gmail.send"]), CONNECT_SCOPES);
});

test("groupStatus reports what the current token has, including broader Gmail scopes", () => {
  const G = "https://www.googleapis.com/auth";
  const old = [`${G}/spreadsheets`, `${G}/calendar`];
  const byId = (list) => Object.fromEntries(groupStatus(list).map((g) => [g.id, g.granted]));
  assert.deepEqual(byId(old), { sheets: true, sheet_list: false, calendar: true, gmail: false, gmail_drafts: false, meet: false });
  assert.deepEqual(byId([...old, `${G}/gmail.readonly`]), { sheets: true, sheet_list: false, calendar: true, gmail: true, gmail_drafts: false, meet: false });
  assert.deepEqual(byId([...old, `${G}/gmail.modify`]), { sheets: true, sheet_list: false, calendar: true, gmail: true, gmail_drafts: true, meet: false });
  assert.deepEqual(byId([...old, `${G}/gmail.readonly`, `${G}/gmail.compose`]), { sheets: true, sheet_list: false, calendar: true, gmail: true, gmail_drafts: true, meet: false });
  assert.deepEqual(byId([`${G}/gmail.compose`]), { sheets: false, sheet_list: false, calendar: false, gmail: false, gmail_drafts: true, meet: false });
  assert.deepEqual(byId([`${G}/meetings.space.readonly`]), { sheets: false, sheet_list: false, calendar: false, gmail: false, gmail_drafts: false, meet: true });
  assert.deepEqual(byId([]), { sheets: false, sheet_list: false, calendar: false, gmail: false, gmail_drafts: false, meet: false });
});

test("missingCore ignores optional groups, so not allowing drafts is never reported as a problem", () => {
  const G = "https://www.googleapis.com/auth";
  const all = [`${G}/spreadsheets`, `${G}/drive.metadata.readonly`, `${G}/calendar`, `${G}/gmail.readonly`];
  assert.deepEqual(missingCore(groupStatus(all)), []);
  assert.deepEqual(missingCore(groupStatus([`${G}/calendar`])).map((g) => g.id), ["sheets", "sheet_list", "gmail"]);
});
