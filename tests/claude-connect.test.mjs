// "Connect to Claude": the OAuth sign-in Claude uses, who can get through it, how it ends, and that it only opens reading.
// Claude itself is played by this file, following Anthropic's connector documentation. The first real connection from
// claude.ai is still the real test.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import * as mcpRoute from "../src/app/api/mcp/route.ts";
import { POST as tokenRoute } from "../src/app/api/oauth/token/route.ts";
import { POST as registerRoute } from "../src/app/api/oauth/register/route.ts";
import { ACCESS_TTL_S, CALLBACKS, CONNECTION_TTL_S, allowedUrl, checkAccess, claudeConnection, disconnectClaude, exchange, readAuthorizeRequest, refusedUrl, resourceMetadata, serverMetadata } from "../src/lib/claude/oauth.ts";
import { signToken } from "../src/lib/session.ts";
import { newMcpKey, saveMcpKey } from "../src/lib/settings.ts";
import { createMemoryStore, setStoreForTests } from "../src/lib/store.ts";

const SITE = "https://site.example";
const OWNER = "owner@example.com";
const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;

let store;
beforeEach(() => {
  process.env.SESSION_SECRET = "c".repeat(40);
  process.env.ALLOWED_EMAILS = OWNER;
  process.env.GOOGLE_REDIRECT_URI = `${SITE}/api/auth/google/callback`;
  delete process.env.MCP_API_KEY;
  store = { ...createMemoryStore(), kind: "file" };
  setStoreForTests(store);
});

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
const ask = (challenge, o = {}) => ({ client_id: "claude", redirect_uri: CALLBACKS[0], response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "st&te", resource: `${SITE}/api/mcp`, ...o });
const read = (fields) => readAuthorizeRequest((n) => fields[n]);
const form = (o) => new URLSearchParams({ client_id: "claude", ...o });
/** Presses Allow and returns what Claude would send to the token endpoint. */
function allow(now = NOW) {
  const p = pkce();
  const back = new URL(allowedUrl(read(ask(p.challenge)), OWNER, now));
  return { back, swap: { grant_type: "authorization_code", code: back.searchParams.get("code"), redirect_uri: CALLBACKS[0], code_verifier: p.verifier, resource: `${SITE}/api/mcp` } };
}
async function connect(now = NOW) {
  const a = await exchange(form(allow(now).swap), now);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  return a.body;
}
const renew = (token, now) => exchange(form({ grant_type: "refresh_token", refresh_token: token }), now);
const mcp = (token) => mcpRoute.POST(new Request(`${SITE}/api/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));

/** The tools a real MCP client sees through the real route. */
async function tools(token) {
  const client = new Client({ name: "claude", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: async (url, init) => (init?.method === "GET" ? new Response(null, { status: 405 }) : mcpRoute[init?.method ?? "GET"](new Request(url, init))),
    })
  );
  const list = (await client.listTools()).tools;
  return { client, list, names: list.map((t) => t.name) };
}

test("Claude can find the sign-in: the 401 points to it, and the pages say what Claude needs", async () => {
  const res = await mcp(null);
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("www-authenticate"), `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp", scope="read"`);
  assert.equal((await mcp("wrong")).status, 401);
  assert.equal(resourceMetadata().resource, `${SITE}/api/mcp`);
  const s = serverMetadata();
  assert.deepEqual(resourceMetadata().authorization_servers, [s.issuer]);
  assert.deepEqual(s.code_challenge_methods_supported, ["S256"]);
  assert.ok(s.scopes_supported.includes("offline_access"));
});

test("only Claude's own addresses can register, and nothing is stored", async () => {
  store.set = () => assert.fail("stored something");
  const post = (body) => registerRoute(new Request(`${SITE}/x`, { method: "POST", body }));
  const ok = await post(JSON.stringify({ client_name: "Claude", redirect_uris: [CALLBACKS[0]] }));
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).client_id, "claude");
  for (const uris of [["https://evil.example/cb"], [CALLBACKS[0], "https://evil.example/cb"], [`${CALLBACKS[0]}/x`], ["http://localhost:3000/callback"], [], "x", undefined]) {
    assert.equal((await post(JSON.stringify({ redirect_uris: uris }))).status, 400, String(uris));
  }
  assert.equal((await post("{bad")).status, 400);
  assert.equal((await post("x".repeat(30_000))).status, 400);
});

test("a request that isn't exactly right is refused, so nobody is ever sent to another address", () => {
  const { challenge } = pkce();
  assert.ok(read(ask(challenge)));
  assert.ok(read(ask(challenge, { resource: undefined, state: undefined })));
  for (const wrong of [
    { client_id: "other" }, { redirect_uri: "https://evil.example" }, { redirect_uri: `${CALLBACKS[0]}?x=1` }, { redirect_uri: [CALLBACKS[0], "https://evil.example"] },
    { response_type: "token" }, { code_challenge: undefined }, { code_challenge: "short" }, { code_challenge_method: "plain" }, { code_challenge_method: undefined },
    { resource: "https://other.example/api/mcp" }, { state: "x".repeat(5000) },
  ]) {
    assert.equal(read(ask(challenge, wrong)), null, JSON.stringify(wrong).slice(0, 60));
  }
});

test("Don't allow tells Claude no, and gives nothing", () => {
  const url = new URL(refusedUrl(read(ask(pkce().challenge))));
  assert.equal(url.origin + url.pathname, CALLBACKS[0]);
  assert.equal(url.searchParams.get("error"), "access_denied");
  assert.equal(url.searchParams.get("state"), "st&te");
  assert.equal(url.searchParams.get("code"), null);
});

test("Allow, swap the code, read: and Claude gets the reading tools only", async () => {
  const { back, swap } = allow();
  assert.equal(back.searchParams.get("state"), "st&te");
  assert.equal(back.searchParams.get("iss"), SITE);
  const res = await tokenRoute(new Request(`${SITE}/x`, { method: "POST", body: form(swap) }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const t = await res.json();
  assert.equal(t.expires_in, ACCESS_TTL_S);

  const claude = await tools(t.access_token);
  for (const n of ["daily_summary", "search_emails", "tally_profit_and_loss", "tally_stock", "read_sheet_range"]) assert.ok(claude.names.includes(n), n);
  assert.ok(claude.list.every((x) => x.annotations?.readOnlyHint === true));
  assert.ok(!claude.names.some((n) => /^(add|complete|log|create|propose)_/.test(n)), claude.names.join());
  const tried = await claude.client.callTool({ name: "add_task", arguments: { title: "x" } }).catch((e) => ({ isError: true, e }));
  assert.equal(tried.isError, true, "a tool that isn't offered can't be called by name either");

  const key = newMcpKey();
  await saveMcpKey(key);
  const full = await tools(key);
  assert.ok(full.names.includes("add_task") && full.names.includes("propose_sheet_update"), "the connection key is unchanged");
  assert.ok(full.names.length > claude.names.length);
});

test("a code works once, soon, and only for whoever asked for it", async () => {
  const wrong = async (change, now = NOW) => assert.equal((await exchange(form({ ...allow().swap, ...change }), now)).body.error, "invalid_grant");
  await wrong({ code_verifier: pkce().verifier });
  await wrong({ code_verifier: "" });
  await wrong({ redirect_uri: CALLBACKS[1] });
  await wrong({ code: "x.y" });
  await wrong({}, NOW + 121_000);
  assert.equal(await claudeConnection(), null, "none of those made a connection");
  const { swap } = allow();
  assert.equal((await exchange(form(swap), NOW)).status, 200);
  assert.equal((await exchange(form(swap), NOW)).body.error, "invalid_grant", "second use");
  assert.equal((await exchange(form({ ...allow().swap, resource: "https://other.example" }), NOW)).body.error, "invalid_target");
  assert.equal((await exchange(form({ ...allow().swap, client_id: "x" }), NOW)).status, 401);
  assert.equal((await exchange(form({ grant_type: "password" }), NOW)).body.error, "unsupported_grant_type");
});

test("one kind of token can't be used as another", async () => {
  const t = await connect();
  assert.equal(await checkAccess(t.refresh_token), false);
  assert.equal((await renew(t.access_token, NOW)).body.error, "invalid_grant");
  const session = signToken("session", { sub: "1", email: OWNER, name: "O" }, process.env.SESSION_SECRET, 600);
  assert.equal(await checkAccess(session), false);
  assert.equal(await checkAccess(allow().swap.code), false);
});

test("an access token ends after an hour, or when made for another site", async () => {
  const t = await connect();
  assert.equal(await checkAccess(t.access_token, NOW + 59 * 60_000), true);
  assert.equal(await checkAccess(t.access_token, NOW + 61 * 60_000), false);
  process.env.GOOGLE_REDIRECT_URI = "https://elsewhere.example/api/auth/google/callback";
  assert.equal(await checkAccess(t.access_token, NOW), false);
});

test("renewing gives a new refresh token; a quick retry is fine, a late reuse ends the connection", async () => {
  const first = await connect();
  const second = (await renew(first.refresh_token, NOW + 1000)).body;
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.equal((await renew(first.refresh_token, NOW + 30_000)).status, 200, "Claude didn't get the answer and asks again");
  assert.equal(await checkAccess(second.access_token, NOW + 31_000), true);

  assert.equal((await renew(first.refresh_token, NOW + 5 * 60_000)).body.error, "invalid_grant");
  assert.equal(await checkAccess(second.access_token, NOW + 5 * 60_000), false, "whoever holds the other one is out too");
  assert.equal((await renew(second.refresh_token, NOW + 5 * 60_000)).body.error, "invalid_grant");
});

test("Disconnect works at once, and connecting again replaces the connection before", async () => {
  const a = await connect();
  await disconnectClaude();
  assert.equal(await checkAccess(a.access_token), false);
  assert.equal((await mcp(a.access_token)).status, 401);
  assert.equal((await renew(a.refresh_token, NOW)).body.error, "invalid_grant");
  const b = await connect();
  const c = await connect();
  assert.equal(await checkAccess(b.access_token), false);
  assert.equal(await checkAccess(c.access_token), true);
});

test("it ends after 90 days however often it is renewed", async () => {
  let t = await connect();
  for (let d = 20; d <= 80; d += 20) t = (await renew(t.refresh_token, NOW + d * DAY)).body;
  const almost = NOW + CONNECTION_TTL_S * 1000 - 60_000;
  t = (await renew(t.refresh_token, almost)).body;
  assert.ok(t.expires_in <= 60);
  assert.equal(await checkAccess(t.access_token, NOW + CONNECTION_TTL_S * 1000 + 1), false);
  assert.equal(await claudeConnection(NOW + CONNECTION_TTL_S * 1000 + 1), null);
});

test("taking the address off ALLOWED_EMAILS, or changing SESSION_SECRET, shuts Claude out", async () => {
  const t = await connect();
  process.env.ALLOWED_EMAILS = "someone@example.com";
  assert.equal(await checkAccess(t.access_token), false);
  assert.equal((await renew(t.refresh_token, NOW)).body.error, "invalid_grant");
  process.env.ALLOWED_EMAILS = OWNER;
  assert.equal(await checkAccess(t.access_token), true);
  process.env.SESSION_SECRET = "d".repeat(40);
  assert.equal(await checkAccess(t.access_token), false);
});

test("if storage can't be reached or won't last, nobody gets in", async () => {
  const t = await connect();
  const { swap } = allow();
  store.get = store.setIfAbsent = async () => { throw new Error("down"); };
  assert.equal((await mcp(t.access_token)).status, 503);
  assert.equal((await tokenRoute(new Request(`${SITE}/x`, { method: "POST", body: form(swap) }))).status, 503);
  setStoreForTests(createMemoryStore());
  assert.throws(() => allow(), /nowhere safe/);
});

test("the token endpoint takes a form of a normal size, nothing else", async () => {
  const post = (body, type) => tokenRoute(new Request(`${SITE}/x`, { method: "POST", body, headers: { "Content-Type": type } }));
  assert.equal((await post("{}", "application/json")).status, 400);
  assert.equal((await post("x".repeat(30_000), "application/x-www-form-urlencoded")).status, 400);
});
