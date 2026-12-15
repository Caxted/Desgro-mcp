import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  escapeHtml,
  isEmailAllowed,
  newPkce,
  newState,
  parseAllowedEmails,
  readSession,
  safeEqual,
  sanitizeNext,
  signToken,
  usableSecret,
  verifyToken,
} from "../src/lib/session.ts";

const SECRET = "s".repeat(48);
const NOW = 1_800_000_000_000; // fixed clock so expiry tests are deterministic
const USER = { sub: "1234567890", email: "owner@example.com", name: "Owner" };

test("a signed token verifies and carries its data plus iat/exp", () => {
  const token = signToken("session", USER, SECRET, 3600, NOW);
  const data = verifyToken("session", token, SECRET, NOW + 1000);
  assert.equal(data?.email, USER.email);
  assert.equal(data?.exp - data?.iat, 3600);
});

test("a token is rejected under a different secret", () => {
  const token = signToken("session", USER, SECRET, 3600, NOW);
  assert.equal(verifyToken("session", token, "t".repeat(48), NOW), null);
});

test("a token minted for one purpose can't be replayed as another", () => {
  const tx = signToken("oauth-tx", { state: "a", verifier: "b", mode: "login", next: "/" }, SECRET, 600, NOW);
  assert.equal(verifyToken("session", tx, SECRET, NOW), null);
});

test("editing the payload invalidates the signature", () => {
  const token = signToken("session", USER, SECRET, 3600, NOW);
  const [body, sig] = token.split(".");
  const forged = JSON.parse(Buffer.from(body, "base64url").toString());
  forged.email = "attacker@example.com";
  const forgedBody = Buffer.from(JSON.stringify(forged)).toString("base64url");
  assert.equal(verifyToken("session", `${forgedBody}.${sig}`, SECRET, NOW), null);
});

test("tokens expire exactly at exp", () => {
  const token = signToken("session", USER, SECRET, 3600, NOW);
  assert.ok(verifyToken("session", token, SECRET, NOW + 3599_000));
  assert.equal(verifyToken("session", token, SECRET, NOW + 3600_000), null);
});

test("malformed tokens never throw, they just fail", () => {
  for (const bad of ["", "abc", "a.b.c", "a.b", ".", "..", undefined, null, "e30.e30"]) {
    assert.equal(verifyToken("session", bad, SECRET, NOW), null, String(bad));
  }
});

test("readSession enforces the allow-list on every call (so removal locks you out at once)", () => {
  const token = signToken("session", USER, SECRET, 3600, NOW);
  assert.ok(readSession(token, SECRET, ["owner@example.com"], NOW));
  assert.ok(readSession(token, SECRET, ["OWNER@Example.com"].map((s) => s.toLowerCase()), NOW));
  assert.equal(readSession(token, SECRET, ["someone-else@example.com"], NOW), null);
  assert.equal(readSession(token, SECRET, [], NOW), null);
});

test("readSession fails closed without a usable secret", () => {
  const token = signToken("session", USER, SECRET, 3600, NOW);
  assert.equal(readSession(token, null, ["owner@example.com"], NOW), null);
});

test("readSession rejects a validly-signed token that lacks the expected fields", () => {
  const token = signToken("session", { hello: "world" }, SECRET, 3600, NOW);
  assert.equal(readSession(token, SECRET, ["owner@example.com"], NOW), null);
});

test("usableSecret rejects short secrets", () => {
  assert.equal(usableSecret("short"), null);
  assert.equal(usableSecret(undefined), null);
  assert.equal(usableSecret(SECRET), SECRET);
});

test("parseAllowedEmails handles commas, spaces, semicolons and case", () => {
  assert.deepEqual(parseAllowedEmails(" A@x.com, b@Y.com ;c@z.com\n d@w.com "), [
    "a@x.com",
    "b@y.com",
    "c@z.com",
    "d@w.com",
  ]);
  assert.deepEqual(parseAllowedEmails(undefined), []);
  assert.deepEqual(parseAllowedEmails(""), []);
});

test("isEmailAllowed is case-insensitive and exact (no partial/domain matches)", () => {
  const allowed = ["owner@example.com"];
  assert.ok(isEmailAllowed("Owner@Example.com", allowed));
  assert.equal(isEmailAllowed("owner@example.com.evil.com", allowed), false);
  assert.equal(isEmailAllowed("xowner@example.com", allowed), false);
  assert.equal(isEmailAllowed("", allowed), false);
});

test("sanitizeNext only lets same-site relative paths through", () => {
  const ok = ["/", "/setup", "/setup?x=1", "/some/deep/path"];
  for (const p of ok) assert.equal(sanitizeNext(p), p);

  const bad = [
    "//evil.com",
    "https://evil.com",
    "http://evil.com/x",
    "javascript:alert(1)",
    "/\\evil.com",
    "/a\\b",
    "/a\nb",
    "/api/auth/google",
    "/login",
    "/login?next=/x",
    "evil.com",
    "",
    null,
    undefined,
  ];
  for (const p of bad) assert.equal(sanitizeNext(p), "/", String(p));
});

test("PKCE challenge is the base64url SHA-256 of the verifier, and values are random", () => {
  const a = newPkce();
  assert.equal(a.challenge, createHash("sha256").update(a.verifier).digest("base64url"));
  assert.match(a.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.verifier, newPkce().verifier);
  assert.notEqual(newState(), newState());
});

test("safeEqual compares correctly including different lengths", () => {
  assert.ok(safeEqual("abc", "abc"));
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("", "a"), false);
});

test("escapeHtml neutralises markup", () => {
  assert.equal(escapeHtml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
});
