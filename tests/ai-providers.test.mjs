// ChatGPT and Gemini standing in for Claude. Both services are pretend ones that answer in their own format.
import test from "node:test";
import assert from "node:assert/strict";

process.env.SESSION_SECRET = "test-session-secret-that-is-long-enough-123456";
for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "SARVAM_API_KEY", "CHAT_MODEL"]) delete process.env[name];

const { compatClient, forgetBusyModels, geminiSchema } = await import("@/lib/ai/compat");
const { checkKeyAndModel, cleanProviderKey } = await import("@/lib/ai/keys");
const { runChat } = await import("@/lib/chat/run");
const { writeBriefing } = await import("@/lib/analysis/briefing");
const { errorForLog, plainAssistantError } = await import("@/lib/chat/errors");
const { chatConfigured, openAssistant } = await import("@/lib/chat/config");
const settings = await import("@/lib/settings");
const { createMemoryStore, setStoreForTests } = await import("@/lib/store");
setStoreForTests({ ...createMemoryStore(), kind: "file" }); // a memory store that claims to last

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
/** Answers with `answers` in turn and records each request body. */
function service(answers, sent) {
  return async (url, init) => {
    sent.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    return reply(answers[sent.length - 1]);
  };
}
const toolbox = {
  tools: [{ name: "list_tasks", description: "Tasks", input_schema: { type: "object", properties: { status: { type: "string" } } } }],
  has: (n) => n === "list_tasks",
  isReadOnly: () => true,
  call: async () => ({ text: "1 task: send the quote", isError: false }),
  close: async () => {},
};
async function ask(client, model) {
  const events = [];
  await runChat({ client, model, toolbox, history: [{ role: "user", content: "My tasks?" }], secret: "s".repeat(40), emit: (e) => events.push(e) });
  return events;
}
const textOf = (events) => events.filter((e) => e.type === "text").map((e) => e.text).join("");

test("ChatGPT: looks something up, hands its notes back, then answers", async () => {
  const sent = [];
  const notes = { type: "reasoning", id: "rs_1", encrypted_content: "sealed", summary: [] };
  const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "list_tasks", arguments: '{"status":"open"}' };
  const client = compatClient(
    "openai",
    "sk-test",
    service(
      [
        { status: "completed", output: [notes, call] },
        { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "You have one task." }] }] },
      ],
      sent
    )
  );
  const events = await ask(client, "gpt-6.2-sol");
  assert.equal(textOf(events), "You have one task.");
  assert.equal(sent[0].url, "https://api.openai.com/v1/responses");
  assert.equal(sent[0].auth, "Bearer sk-test");
  assert.equal(sent[0].body.store, false);
  assert.equal(sent[0].body.tools[0].name, "list_tasks");
  assert.deepEqual(sent[1].body.input.slice(1), [notes, call, { type: "function_call_output", call_id: "call_1", output: "1 task: send the quote" }]);
});

test("Gemini: the thought signature goes back exactly as it came", async () => {
  const sent = [];
  const call = { id: "c1", type: "function", function: { name: "list_tasks", arguments: "{}" }, extra_content: { google: { thought_signature: "abc" } } };
  const client = compatClient(
    "gemini",
    "g-key",
    service(
      [
        { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [call] } }] },
        { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "One task." } }] },
      ],
      sent
    )
  );
  assert.equal(textOf(await ask(client, "gemini-helium")), "One task.");
  const [, , turn, result] = sent[1].body.messages;
  assert.deepEqual(turn.tool_calls[0], call);
  assert.deepEqual(result, { role: "tool", tool_call_id: "c1", content: "1 task: send the quote" });
});

test("the briefing works through either service", async () => {
  const client = compatClient("openai", "sk-test", service([{ output: [{ type: "message", content: [{ type: "output_text", text: "## Right now\n- Nothing" }] }], usage: { input_tokens: 5, output_tokens: 7 } }], []));
  const briefing = await writeBriefing({ client, model: "gpt-6.2-sol", gathered: { sources: [], data: {} } });
  assert.equal(briefing.text, "## Right now\n- Nothing");
  assert.deepEqual(briefing.usage, { input: 5, output: 7 });
});

test("Gemini gets only the parts of a tool description it accepts", () => {
  const out = geminiSchema({
    type: "object",
    additionalProperties: false,
    properties: { format: { type: "string", pattern: "x", default: "a" }, when: { type: ["string", "null"] }, kind: { const: "task" } },
    required: ["format"],
  });
  assert.deepEqual(out, {
    type: "object",
    properties: { format: { type: "string" }, when: { type: "string", nullable: true }, kind: { enum: ["task"] } },
    required: ["format"],
  });
});

const question = { model: "gemini-big", max_tokens: 10, messages: [{ role: "user", content: "hi" }] };
/** `answers` maps a model to a status, or to "silent" for one that never replies. */
async function tryModels(answers, { signal, model = "gemini-big", ...options } = {}) {
  const asked = [];
  const client = compatClient("gemini", "k", (_url, init) => {
    const { model } = JSON.parse(init.body);
    asked.push(model);
    const status = answers[model];
    if (status === "silent") {
      // The timer only keeps the test running: Node doesn't wait for AbortSignal.timeout on its own.
      const alive = setTimeout(() => {}, 5000);
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => (clearTimeout(alive), reject(init.signal.reason))));
    }
    const ok = { choices: [{ finish_reason: "stop", message: { role: "assistant", content: `from ${model}` } }] };
    return Promise.resolve(new Response(JSON.stringify(status === 200 ? ok : {}), { status }));
  }, { silentMs: 20, ...options });
  const result = await client.messages.create({ ...question, model }, { signal }).catch((e) => e);
  return { asked, text: result.content?.[0].text, message: result.message };
}

test("when Gemini is busy, silent or out of allowance, a lighter model answers, and the next question goes straight to it", async () => {
  for (const trouble of [503, 429, "silent"]) {
    forgetBusyModels();
    const answers = { "gemini-big": trouble, "gemini-3.5-flash-lite": 200 };
    assert.deepEqual(await tryModels(answers), { asked: ["gemini-big", "gemini-3.5-flash-lite"], text: "from gemini-3.5-flash-lite", message: undefined });
    assert.deepEqual((await tryModels(answers)).asked, ["gemini-3.5-flash-lite"]);
  }
  forgetBusyModels();
});

test("if every Gemini model fails the owner is told; a refused key isn't tried on other models", async () => {
  forgetBusyModels();
  const down = await tryModels({ "gemini-big": 503, "gemini-3.5-flash-lite": 404, "gemini-3.1-flash-lite": 503 });
  assert.equal(down.asked.length, 3);
  assert.match(down.message, /having trouble/);
  forgetBusyModels();
  const refused = await tryModels({ "gemini-big": 401 });
  assert.equal(refused.asked.length, 1);
  assert.match(refused.message, /refused/);
  const missing = await tryModels({ "gemini-big": 404 });
  assert.equal(missing.asked.length, 1);
  assert.match(missing.message, /gemini-big/);
});

test("pressing Stop stops, and doesn't start another model", async () => {
  forgetBusyModels();
  const r = await tryModels({ "gemini-big": "silent" }, { signal: AbortSignal.timeout(5), silentMs: 1000 });
  assert.equal(r.asked.length, 1);
});

test("ChatGPT is tried again when it is overloaded", async () => {
  let calls = 0;
  const client = compatClient("openai", "k", async () => new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: "Hello." }] }] }), { status: ++calls < 3 ? 503 : 200 }), { retryWaits: [1, 1] });
  assert.equal((await client.messages.create(question)).content[0].text, "Hello.");
  assert.equal(calls, 3);
});

test("failures are put in plain words, and keys never reach the log", async () => {
  const failing = (status, body) => compatClient("openai", "k", async () => new Response(body, { status }), { retryWaits: [] });
  const run = (client) => client.messages.create({ model: "m1x", max_tokens: 10, messages: [{ role: "user", content: "hi" }] });
  for (const [status, body, expected] of [
    [401, "", /refused/],
    [429, "insufficient_quota", /credit or free quota/],
    [429, "slow down", /busy/],
    [404, "", /m1x/],
    [500, "", /having trouble/],
  ]) {
    const error = await run(failing(status, body)).catch((e) => e);
    assert.match(plainAssistantError(error), expected);
  }
  const leaked = await run(failing(400, "bad key sk-proj-abcdefgh12345678 AIzaSyA1234567890abcdef")).catch((e) => e);
  assert.ok(!/abcdefgh12345678|SyA1234567890/.test(errorForLog(leaked)));
});

test("a key check picks the best model the key can use", async () => {
  const list = async () => reply({ data: [{ id: "models/gemini-3.6-flash" }, { id: "models/gemini-3.5-flash-lite" }] });
  assert.deepEqual(await checkKeyAndModel("gemini", "k", null, list), { ok: true, model: "gemini-3.6-flash" });
  assert.equal((await checkKeyAndModel("gemini", "k", "gemini-9", list)).ok, false);
  assert.equal((await checkKeyAndModel("gemini", "k", null, async () => reply({}, 400))).why, "refused");
  assert.equal((await checkKeyAndModel("openai", "k", null, async () => reply({}, 401))).why, "refused");
  assert.equal(cleanProviderKey("openai", "sk-ant-" + "a".repeat(40)), null, "an Anthropic key in the OpenAI box");
});

test("the owner's choice of AI decides which key is used", async () => {
  settings.forgetSettingsCache();
  assert.equal(await settings.getProvider(), "anthropic");
  assert.equal(await chatConfigured(), false);
  await settings.saveProvider("gemini");
  assert.equal(await openAssistant(), null, "chosen, but no key yet");
  await settings.saveServiceKey("gemini", "gemini-key-000000000000000000");
  const assistant = await openAssistant();
  assert.equal(assistant.provider, "gemini");
  assert.equal(assistant.model, "gemini-helium");
  await settings.saveModel("gemini", "gemini-3.6-flash");
  assert.equal((await openAssistant()).model, "gemini-3.6-flash");
  assert.deepEqual(await settings.serviceKeyInfo("gemini"), { source: "saved", hint: "…0000" });
  await settings.removeServiceKey("gemini");
  assert.equal(await chatConfigured(), false);
  await settings.saveProvider("anthropic");
});
