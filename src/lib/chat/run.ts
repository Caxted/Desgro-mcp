import type Anthropic from "@anthropic-ai/sdk";
import { MAX_REPLY_TOKENS, MAX_TOOL_ROUNDS } from "@/lib/chat/config";
import { errorForLog, plainAssistantError } from "@/lib/chat/errors";
import type { ChatMessage } from "@/lib/chat/history";
import { NotShowable, PENDING_TTL_S, createCallToken, describeCall, type Line } from "@/lib/chat/pending";
import { systemBlocks } from "@/lib/chat/prompt";
import type { Toolbox } from "@/lib/chat/toolbox";

/** What the browser is told while an answer is being made, one JSON object per line. */
export type ChatEvent =
  | { type: "text"; text: string }
  /** A short "what I'm doing now" line, replaced by the next one. */
  | { type: "status"; text: string }
  /** The assistant prepared an edit: show a "Review and approve" button that opens the approval page. */
  | {
      type: "approval";
      url: string;
      summary: string;
      changes: { field: string; from: string | null; to: string | null }[];
      warnings: string[];
      expiresInMinutes: number;
    }
  /** The assistant wants to make a small change: show these details and a Confirm button. */
  | { type: "pending"; token: string; title: string; lines: Line[]; expiresInMinutes: number }
  | { type: "error"; message: string }
  | { type: "done" };

const STATUS: Record<string, string> = {
  daily_summary: "Checking your day…",
  get_reminders: "Checking what needs attention…",
  get_today_schedule: "Checking today's calendar…",
  get_upcoming_events: "Checking your calendar…",
  get_calendar_event: "Opening that event…",
  emails_needing_reply: "Looking through your email…",
  list_inbox: "Looking through your email…",
  search_emails: "Searching your email…",
  get_email: "Reading that email…",
  list_tasks: "Checking your tasks…",
  list_clients: "Checking your clients…",
  list_followups_due: "Checking your follow-ups…",
  get_spreadsheet: "Opening the sheet…",
  read_sheet_range: "Reading the sheet…",
  list_recent_meetings: "Looking at your recent meetings…",
  get_meeting_transcript: "Reading the meeting transcript…",
};
const statusFor = (tool: string) => STATUS[tool] ?? (tool.startsWith("propose_") ? "Getting that ready…" : "Working on it…");

/** Models from the 5 family take an effort setting. Older ones reject it, so it is only sent where it is known to work. */
const takesEffort = (model: string) => /^claude-(opus|sonnet|haiku|fable|mythos)-5/.test(model);

export type RunOptions = {
  client: Pick<Anthropic, "messages">;
  model: string;
  toolbox: Toolbox;
  history: ChatMessage[];
  /** Signs the Confirm cards. */
  secret: string;
  emit: (event: ChatEvent) => void;
  now?: Date;
  signal?: AbortSignal;
};

/**
 * One question, answered. Asks the model, runs any harmless lookups it asks for, and repeats until it has
 * an answer (or hits the round limit). Anything that would change something is NOT run: it becomes a card.
 */
export async function runChat(opts: RunOptions): Promise<void> {
  const { client, model, toolbox, secret, emit, signal } = opts;
  const messages: Anthropic.MessageParam[] = opts.history.map((m) => ({ role: m.role, content: m.content }));
  let spoke = false;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let breakAdded = false;
      const stream = client.messages.stream(
        {
          model,
          max_tokens: MAX_REPLY_TOKENS,
          system: systemBlocks(opts.now ?? new Date()),
          tools: toolbox.tools,
          messages,
          ...(takesEffort(model) ? { output_config: { effort: "medium" as const } } : {}),
        },
        { signal }
      );
      stream.on("text", (delta: string) => {
        if (spoke && !breakAdded) {
          emit({ type: "text", text: "\n\n" }); // a new paragraph after the "let me check" before the lookup
        }
        breakAdded = true;
        spoke = true;
        emit({ type: "text", text: delta });
      });
      const reply = await stream.finalMessage();

      if (reply.stop_reason === "refusal") {
        emit({ type: "text", text: `${spoke ? "\n\n" : ""}I can't help with that one.` });
        break;
      }
      if (reply.stop_reason === "max_tokens") {
        emit({ type: "text", text: "\n\n(That answer got cut short. Try asking for a smaller piece.)" });
        break;
      }
      if (reply.stop_reason !== "tool_use") break;

      // The assistant turn goes back exactly as it came (the model's own notes included), then one answer per tool call.
      messages.push({ role: "assistant", content: reply.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of reply.content) {
        if (block.type !== "tool_use") continue;
        results.push(await answerToolCall(block, toolbox, secret, emit));
      }
      messages.push({ role: "user", content: results });

      if (round === MAX_TOOL_ROUNDS - 1) {
        emit({ type: "text", text: "\n\nI stopped here because that was taking too many steps. Ask me again, more simply, and I'll pick it up." });
      }
    }
  } catch (e) {
    if (signal?.aborted) return; // the owner pressed Stop or closed the page
    console.error("[assistant]", errorForLog(e));
    emit({ type: "error", message: plainAssistantError(e) });
  }
}

async function answerToolCall(
  block: Anthropic.ToolUseBlock,
  toolbox: Toolbox,
  secret: string,
  emit: (event: ChatEvent) => void
): Promise<Anthropic.ToolResultBlockParam> {
  const name = block.name;
  const args = block.input && typeof block.input === "object" && !Array.isArray(block.input) ? (block.input as Record<string, unknown>) : {};
  const reply = (content: string, isError = false): Anthropic.ToolResultBlockParam => ({
    type: "tool_result",
    tool_use_id: block.id,
    content,
    ...(isError ? { is_error: true } : {}),
  });

  if (!toolbox.has(name)) return reply("That isn't something you can do. Tell the owner you can't do that.", true);

  // ---- a change: never run here. Show the owner exactly what it would do, and wait for their button. ----
  if (!toolbox.isReadOnly(name)) {
    try {
      const { title, lines } = await describeCall(name, args);
      const token = createCallToken(name, args, secret);
      emit({ type: "pending", token, title, lines, expiresInMinutes: PENDING_TTL_S / 60 });
      return reply(
        "NOT DONE YET. The owner has been shown a card with these details and a Confirm button. Nothing changes unless they press it. Tell them what you lined up and that it is waiting for their Confirm. Do not say it is done."
      );
    } catch (e) {
      if (e instanceof NotShowable) return reply(e.message, true);
      throw e;
    }
  }

  // ---- harmless lookups run straight away ----
  emit({ type: "status", text: statusFor(name) });
  const out = await toolbox.call(name, args);
  return reply(showApprovalButton(out.text, emit), out.isError);
}

/**
 * Edits are prepared by "propose" tools, which return a link to the approval page. The owner gets that as a
 * button, and the model gets a result without the link (so it can't paste a long address into the chat).
 */
function showApprovalButton(text: string, emit: (event: ChatEvent) => void): string {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return text;
  }
  if (data.status !== "needs_owner_approval" || typeof data.approval_url !== "string") return text;

  let path: string;
  try {
    const url = new URL(data.approval_url);
    if (url.pathname !== "/approve") return text;
    path = `${url.pathname}${url.search}`; // relative on purpose: always this site, wherever it is hosted
  } catch {
    return text;
  }

  const changes = Array.isArray(data.changes)
    ? (data.changes as { field?: unknown; from?: unknown; to?: unknown }[]).slice(0, 10).map((c) => ({
        field: String(c.field ?? ""),
        from: c.from == null ? null : String(c.from),
        to: c.to == null ? null : String(c.to),
      }))
    : [];
  emit({
    type: "approval",
    url: path,
    summary: typeof data.summary === "string" ? data.summary : "A change is ready for you to look over.",
    changes,
    warnings: Array.isArray(data.warnings) ? data.warnings.map(String).slice(0, 5) : [],
    expiresInMinutes: typeof data.expires_in_minutes === "number" ? data.expires_in_minutes : 30,
  });

  const forModel = { ...data };
  delete forModel.approval_url; // the model gets the summary, never the address
  delete forModel.next_step; // that note is for people who have to hand the link over themselves
  return JSON.stringify({
    ...forModel,
    shown_to_owner:
      "The app is showing the owner a 'Review and approve' button for this change. Tell them in one sentence what you prepared and to press the button. Do not say it is done. Do not write any link.",
  });
}
