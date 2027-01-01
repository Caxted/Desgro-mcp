/**
 * Lets ChatGPT and Gemini stand in for Claude. The assistant and the briefing were written against the
 * Anthropic SDK, so this offers the two calls they use (messages.stream and messages.create), turns the
 * request into the other service's format, and turns the answer back.
 *
 *   ChatGPT  OpenAI's Responses API (some OpenAI models refuse tools on the older chat endpoint)
 *   Gemini   Google's OpenAI-compatible chat endpoint
 *
 * One difference from Claude: the answer arrives all at once, not word by word.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { PROVIDER_INFO, type OtherProvider } from "./providers";

export type AssistantClient = Pick<Anthropic, "messages">;

/** A failure already put into words the owner can read. `detail` is for the server log. */
export class ProviderError extends Error {
  detail: string;
  constructor(message: string, detail = "") {
    super(message);
    this.name = "ProviderError";
    this.detail = detail;
  }
}

const URLS: Record<OtherProvider, string> = {
  openai: "https://api.openai.com/v1/responses",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
};
/** These models think before answering, and the thinking counts against the reply's length limit. */
const THINKING_ROOM = 6000;
/** Waits before trying the same model again when the service says it is overloaded. That usually passes in seconds. */
const RETRY_WAITS_MS = [1000, 3000];
/**
 * Gemini's popular models can be overloaded for hours, and then often don't answer at all. So for Gemini a lighter
 * model takes over instead: at once if the first one says it is busy, or when it has been silent for too long.
 */
const GEMINI_SPARES = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const SILENT_MS = 12_000;
/** A model that let us down is left alone this long, so the next question doesn't wait for it again. */
const REST_MS = 5 * 60_000;
const resting = new Map<string, number>();
export const forgetBusyModels = () => resting.clear();
const OVERLOADED = new Set([500, 502, 503, 504]);
const GENERIC = "Something went wrong with Nila. Try again, and if it keeps happening, tell whoever set up this site.";

type Params = {
  model: string;
  max_tokens: number;
  system?: string | Anthropic.TextBlockParam[];
  tools?: Anthropic.Tool[];
  messages: Anthropic.MessageParam[];
};
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
type Reply = {
  content: Block[];
  stop_reason: "end_turn" | "tool_use" | "max_tokens" | "refusal";
  usage: { input_tokens: number; output_tokens: number };
};
/** What the service sent for a turn, kept so it can be handed back unchanged (both services insist on that). */
type Memory = WeakMap<object, unknown[]>;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

function explain(status: number, body: string, provider: OtherProvider, model: string): string {
  const { company } = PROVIDER_INFO[provider];
  if (status === 401 || status === 403 || /api key not valid|incorrect api key|invalid api key/i.test(body)) {
    return `${company} refused Nila's key. Open Setup and paste a new one in step 4.`;
  }
  if (status === 429 && /quota|billing/i.test(body)) {
    return `The ${company} account that pays for Nila has run out of credit or free quota. Check it with ${company}, then try again.`;
  }
  if (status === 429) return "Nila is busy right now. Try again in a minute.";
  if (status === 404 || /model_not_found/i.test(body)) {
    return `Nila's model (${model}) isn't available on this key. Open Setup, step 4, and enter a different model.`;
  }
  if (status >= 500) return "Nila's service is having trouble. Try again in a minute.";
  return GENERIC;
}

const parseArgs = (raw: unknown): Record<string, unknown> => {
  try {
    const value = JSON.parse(String(raw)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/**
 * Gemini sometimes splits a time at its last colon and leaves the front part in the name, sending
 * {"start_iso:2027-01-02T15:00": 0} for {"start_iso": "2027-01-02T15:00:00"}. The card then has no time and
 * Confirm fails. No tool has a colon in a name, so such a pair is put back together.
 */
const mendSplitTimes = (args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(args).map(([name, value]) => {
      const split = /^(\w+):(\d{4}-\d{2}-\d{2}T\d{2}(?::\d{2}){0,2}(?:[+-]\d{2})?)$/.exec(name);
      return split && /^\d{1,2}Z?$/.test(String(value)) ? [split[1], `${split[2]}:${String(value).padStart(2, "0")}`] : [name, value];
    })
  );

const resultText = (block: Anthropic.ToolResultBlockParam): string => {
  const text = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
  return block.is_error ? `Error: ${text}` : text;
};

const systemText = (system: Params["system"]): string =>
  typeof system === "string" ? system : (system ?? []).map((b) => b.text).join("\n\n");

/** Gemini accepts only part of JSON Schema. The tools check their own input, so dropping the rest is safe. */
export function geminiSchema(schema: Json): Json {
  if (!schema || typeof schema !== "object") return schema;
  const out: Json = {};
  for (const [key, value] of Object.entries(schema as Record<string, Json>)) {
    if (key === "properties") out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, geminiSchema(v)]));
    else if (key === "items") out.items = geminiSchema(value);
    else if (key === "anyOf" || key === "oneOf") out.anyOf = (value as Json[]).map(geminiSchema);
    else if (key === "const") out.enum = [value];
    else if (key === "type" && Array.isArray(value)) {
      out.type = value.find((t) => t !== "null") ?? "string";
      if (value.includes("null")) out.nullable = true;
    } else if (["type", "description", "required", "enum", "minimum", "maximum", "minItems", "maxItems", "nullable"].includes(key)) {
      out[key] = value;
    }
  }
  return out;
}

/** The conversation so far, in the shape `toResult` and `toText` describe. */
function history(
  messages: Anthropic.MessageParam[],
  memory: Memory,
  toResult: (id: string, output: string) => unknown
): unknown[] {
  const out: unknown[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    const kept = memory.get(m.content);
    if (kept) {
      out.push(...kept);
      continue;
    }
    for (const b of m.content) {
      if (b.type === "tool_result") out.push(toResult(b.tool_use_id, resultText(b)));
      else if (b.type === "text") out.push({ role: m.role, content: b.text });
    }
  }
  return out;
}

function openAiRequest(p: Params, memory: Memory): object {
  const reasons = /^(gpt-[5-9]|o\d)/.test(p.model);
  return {
    model: p.model,
    instructions: systemText(p.system),
    input: history(p.messages, memory, (call_id, output) => ({ type: "function_call_output", call_id, output })),
    max_output_tokens: p.max_tokens + THINKING_ROOM,
    store: false, // nothing is kept on OpenAI's side for later
    ...(reasons ? { reasoning: { effort: "low" }, include: ["reasoning.encrypted_content"] } : {}),
    ...(p.tools
      ? { tools: p.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.input_schema, strict: false })) }
      : {}),
  };
}

function openAiReply(body: Json, memory: Memory): Reply {
  if (body?.status === "failed" || !Array.isArray(body?.output)) throw new ProviderError(GENERIC, `openai: ${JSON.stringify(body?.error ?? null)}`);
  let text = "";
  let refused = false;
  const calls: Block[] = [];
  for (const item of body.output as Json[]) {
    if (item.type === "message") {
      for (const part of item.content ?? []) {
        if (part.type === "output_text") text += part.text;
        if (part.type === "refusal") refused = true;
      }
    }
    if (item.type === "function_call") calls.push({ type: "tool_use", id: item.call_id, name: item.name, input: parseArgs(item.arguments) });
  }
  const content: Block[] = [...(text ? [{ type: "text" as const, text }] : []), ...calls];
  memory.set(content, body.output);
  const why = body.incomplete_details?.reason;
  return {
    content,
    stop_reason: why === "max_output_tokens" ? "max_tokens" : calls.length ? "tool_use" : refused || why === "content_filter" ? "refusal" : "end_turn",
    usage: { input_tokens: body.usage?.input_tokens ?? 0, output_tokens: body.usage?.output_tokens ?? 0 },
  };
}

function geminiRequest(p: Params, memory: Memory): object {
  return {
    model: p.model,
    messages: [
      { role: "system", content: systemText(p.system) },
      ...history(p.messages, memory, (tool_call_id, content) => ({ role: "tool", tool_call_id, content })),
    ],
    max_tokens: p.max_tokens + THINKING_ROOM,
    ...(/^gemini-(helium|3|4)/.test(p.model) ? { reasoning_effort: "low" } : {}),
    ...(p.tools
      ? {
          tools: p.tools.map((t) => {
            const parameters = geminiSchema(t.input_schema);
            const takesInput = Object.keys(parameters.properties ?? {}).length > 0;
            return { type: "function", function: { name: t.name, description: t.description, ...(takesInput ? { parameters } : {}) } };
          }),
        }
      : {}),
  };
}

function geminiReply(body: Json, memory: Memory): Reply {
  const choice = body?.choices?.[0];
  const message = choice?.message;
  if (!message) throw new ProviderError(GENERIC, "gemini: no answer in the response");
  const calls: Block[] = (message.tool_calls ?? []).map((c: Json, i: number) => {
    c.id ||= `call_${Date.now()}_${i}`;
    return { type: "tool_use", id: c.id, name: c.function?.name, input: mendSplitTimes(parseArgs(c.function?.arguments)) };
  });
  const text = typeof message.content === "string" ? message.content : "";
  const content: Block[] = [...(text ? [{ type: "text" as const, text }] : []), ...calls];
  memory.set(content, [message]); // whole, including Gemini's "thought signature", which it wants back
  const why = choice.finish_reason;
  return {
    content,
    stop_reason: why === "length" ? "max_tokens" : calls.length ? "tool_use" : why === "content_filter" ? "refusal" : "end_turn",
    usage: { input_tokens: body.usage?.prompt_tokens ?? 0, output_tokens: body.usage?.completion_tokens ?? 0 },
  };
}

export function compatClient(
  provider: OtherProvider,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  { retryWaits = RETRY_WAITS_MS, silentMs = SILENT_MS }: { retryWaits?: number[]; silentMs?: number } = {}
): AssistantClient {
  const memory: Memory = new WeakMap();

  /** The models to try, in order. A resting one goes last rather than away, in case the others fail too. */
  function plan(model: string): { model: string; waitMs: number }[] {
    if (provider === "openai") return [0, ...retryWaits].map((waitMs) => ({ model, waitMs }));
    const all = [model, ...GEMINI_SPARES.filter((m) => m !== model)];
    const rests = (m: string) => (resting.get(m) ?? 0) > Date.now();
    return [...all.filter((m) => !rests(m)), ...all.filter(rests)].map((m) => ({ model: m, waitMs: 0 }));
  }

  async function ask(params: Params, signal?: AbortSignal): Promise<Reply> {
    const timeout = AbortSignal.timeout(55_000); // for all the tries together
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const tries = plan(params.model);
    let res: Response | null = null;
    let answer: Json = null;
    let failure: unknown = null;
    for (const [i, { model, waitMs }] of tries.entries()) {
      const last = i === tries.length - 1;
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (stop.aborted) break; // the owner pressed Stop, or time is up
      const p = { ...params, model };
      let got: Response | null = null;
      try {
        got = await fetchImpl(URLS[provider], {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(provider === "openai" ? openAiRequest(p, memory) : geminiRequest(p, memory)),
          signal: provider === "gemini" && !last ? AbortSignal.any([stop, AbortSignal.timeout(silentMs)]) : stop,
        });
        // Read here too: a silent model may send its headers and then nothing.
        if (got.ok) answer = await got.json();
      } catch (e) {
        if (signal?.aborted) throw e;
        failure = e;
        got = null;
      }
      if (got?.ok) {
        res = got;
        break;
      }
      // Free Gemini keys have a separate allowance per model, so "too many requests" is worth a spare as well.
      const busy = !got || OVERLOADED.has(got.status) || (provider === "gemini" && got.status === 429);
      const missingSpare = got?.status === 404 && model !== params.model;
      if (provider === "gemini" && busy) {
        resting.set(model, Date.now() + REST_MS);
        console.warn(`[assistant] ${model} is ${got ? `busy (${got.status})` : "not answering"}`);
      }
      // What the owner is told is about the model they chose, not about a spare.
      if (got && (!res || model === params.model)) res = got;
      if (!busy && !missingSpare) break;
      if (provider === "openai" && !got) break;
    }
    if (signal?.aborted) throw signal.reason;
    if (!res) throw new ProviderError("Couldn't reach Nila. Check your internet connection and try again.", String(failure));
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ProviderError(explain(res.status, text, provider, params.model), `${provider} ${res.status}: ${text}`);
    }
    return provider === "openai" ? openAiReply(answer, memory) : geminiReply(answer, memory);
  }

  const messages = {
    create: (params: Params, options?: { signal?: AbortSignal }) => ask(params, options?.signal),
    stream(params: Params, options?: { signal?: AbortSignal }) {
      let onText: ((text: string) => void) | null = null;
      const handle = {
        on(event: string, listener: (text: string) => void) {
          if (event === "text") onText = listener;
          return handle;
        },
        async finalMessage() {
          const reply = await ask(params, options?.signal);
          for (const b of reply.content) if (b.type === "text") onText?.(b.text);
          return reply;
        },
      };
      return handle;
    },
  };
  // Only the parts of the Anthropic client that this app calls.
  return { messages } as unknown as AssistantClient;
}
