import type Anthropic from "@anthropic-ai/sdk";
import { MAX_REPLY_TOKENS, MAX_TOOL_ROUNDS, takesEffort } from "@/lib/chat/config";
import { errorForLog, plainAssistantError } from "@/lib/chat/errors";
import type { ChatMessage } from "@/lib/chat/history";
import { NotShowable, PENDING_TTL_S, createCallToken, describeCall, type Line } from "@/lib/chat/pending";
import { systemBlocks, type ChatContext } from "@/lib/chat/prompt";
import { attachRef, choosePdfs, fingerprint, type Pdf } from "@/lib/chat/attach";
import type { Toolbox } from "@/lib/chat/toolbox";
import { DRAFTS_CONNECT_HREF } from "@/lib/problems";
import { replyNote, replyScript } from "@/lib/chat/reply-language";
import { UNFINISHED, asksForMeet, asksToSend, madeUpMeet, meetNote, mentionsMeet, notReadyLine, owesMeet, owesPdf, refuses, ruledOutMeet, wantsSent } from "@/lib/chat/voice-mail";
import { scriptLanguage } from "@/lib/sarvam/languages";
import { NeedsEmailPermission, ProposalError } from "@/lib/edits/errors";
import { prepareSend } from "@/lib/edits/gmail-send";
import type { MadeFile } from "@/lib/pdf/tool";
import { GoogleConnectionError } from "@/lib/google-errors";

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
  /**
   * The assistant wants to make a small change: show these details and a Confirm button.
   * `email` marks an email to send, which the owner may also confirm by saying "send it" (not when there is a warning).
   */
  | { type: "pending"; token: string; title: string; lines: Line[]; expiresInMinutes: number; email?: boolean; warnings?: string[]; replyTo?: string; attached?: string[] }
  /** A finished PDF, whole. The browser keeps it; the server does not. */
  | { type: "file"; name: string; pages: number; base64: string }
  /** Google has to allow sending first: show a button to its page, which comes back to the chat. */
  | { type: "allow"; url: string }
  | { type: "error"; message: string }
  | { type: "done" };

const STATUS: Record<string, string> = {
  daily_summary: "Checking your day…",
  get_reminders: "Checking what needs attention…",
  get_today_schedule: "Checking today's calendar…",
  get_upcoming_events: "Checking your calendar…",
  get_calendar_event: "Opening that event…",
  emails_needing_reply: "Looking through your email…",
  read_new_emails: "Reading your new emails…",
  describe_excel: "Looking through your Excel file…",
  read_excel_rows: "Reading the rows…",
  calculate_excel: "Working out the figures…",
  make_pdf: "Making your PDF…",
  list_inbox: "Looking through your email…",
  search_emails: "Searching your email…",
  get_email: "Reading that email…",
  list_tasks: "Checking your tasks…",
  list_clients: "Checking your clients…",
  list_followups_due: "Checking your follow-ups…",
  list_google_sheets: "Looking for your Google Sheets…",
  describe_google_sheet: "Looking through the sheet…",
  calculate_google_sheet: "Working out the figures…",
  get_spreadsheet: "Opening the sheet…",
  read_sheet_range: "Reading the sheet…",
  list_recent_meetings: "Looking at your recent meetings…",
  get_meeting_transcript: "Reading the meeting transcript…",
};
const NUDGE = {
  pdf: "[Note from the app: The owner asked for a PDF and has not been given one, because you did not call the make_pdf tool in this answer. You CAN make PDFs with it, whatever was said earlier. Look up anything you still need, then call make_pdf now. Only if you truly must ask the owner something first, answer with only the word NOTHING.]",
  email: "[Note from the app: No email is on the owner's screen, because you did not call the send_email tool in this answer. You CAN send email with it, and attach PDFs from this chat with attach_pdfs, whatever was said earlier. If they asked you to send something, or you told them an email is ready, call send_email now with the whole email (and reply_to_message_id if it is a reply). If you must ask them something first (such as the address), or no email was meant to be ready yet, answer with only the word NOTHING.]",
  meet: "[Note from the app: No Google Meet link is being made, because in this answer you did not call create_calendar_event (with add_meet_link true) or add_meet_link. You CAN make Meet links with them, whatever was said earlier. If the owner asked for a Google Meet or a video meeting, call the right tool now (if they gave no time: starting now, for 30 minutes). Never write a meet link yourself. If you must ask them something first, or no new link was wanted, answer with only the word NOTHING.]",
};
/** What the owner typed or said in a message, without the app's note in front of it. */
const ownWords = (content: string) => content.split("]\n").pop() ?? "";

/**
 * Whether a Meet link was asked for: in this question, or in the one before if the assistant only asked something back
 * ("What time?"). `loosely` is enough to tick the option on an event; `plainly` is needed to insist on an event at all.
 */
function meetWanted(history: ChatMessage[]): { loosely: boolean; plainly: boolean } {
  const question = ownWords(history[history.length - 1]?.content ?? "");
  const before = history.slice(0, -1);
  const answeringBack = before[before.length - 1]?.role === "assistant" && /[?？]\s*$/.test(before[before.length - 1].content);
  const earlier = answeringBack && !ruledOutMeet(question) ? ownWords(before.findLast((m) => m.role === "user")?.content ?? "") : "";
  return { loosely: mentionsMeet(question) || mentionsMeet(earlier), plainly: asksForMeet(question) || asksForMeet(earlier) };
}

/** Models often leave the Meet option off, or write it as text. Put right before the card is made, so the card shows it. */
function withMeetOption(args: Record<string, unknown>, wanted: boolean): Record<string, unknown> {
  const { add_meet_link: given, ...rest } = args;
  const asked = given === "true" ? true : given === "false" ? false : (given ?? undefined);
  const value = asked === undefined && wanted && !/^\s*reminder\b/i.test(String(args.title ?? "")) ? true : asked;
  return value === undefined ? rest : { ...rest, add_meet_link: value };
}
/** The same limit as the tool itself, so a card is never shown for an email it would then refuse. */
const MAX_EMAIL_CHARS = 4000;
const statusFor = (tool: string) => STATUS[tool] ?? (tool.startsWith("propose_") ? "Getting that ready…" : "Working on it…");

export type RunOptions = {
  client: Pick<Anthropic, "messages">;
  model: string;
  toolbox: Toolbox;
  history: ChatMessage[];
  /** Where the PDF tool leaves what it made, if there is one (see buildServer). */
  files?: MadeFile[];
  /** PDFs from earlier in the chat that can go on an email. The browser has them. */
  pdfs?: Pdf[];
  /** Signs the Confirm cards. */
  secret: string;
  emit: (event: ChatEvent) => void;
  /** The language the app is set to and the Excel file that is open, if any. */
  context?: ChatContext;
  now?: Date;
  signal?: AbortSignal;
};

/**
 * One question, answered. Asks the model, runs any harmless lookups it asks for, and repeats until it has
 * an answer (or hits the round limit). Anything that would change something is NOT run: it becomes a card.
 */
export async function runChat(opts: RunOptions): Promise<void> {
  const { client, model, toolbox, secret, signal } = opts;
  let said = "";
  let cardShown = false;
  /** Set once the assistant has been told to really make the email or PDF it only talked about. Its words are then not shown again. */
  let nudged = false;
  const question = ownWords(opts.history[opts.history.length - 1]?.content ?? "");
  const meet = meetWanted(opts.history);
  /** What the lookups returned while answering. */
  let looked = "";
  let owed: "email" | "pdf" | "meet" = "email";
  let nothingToSend = false;
  /** The first answer was "I can't": then what is said after putting it right does need to be heard. */
  let refused = false;
  let late = "";
  let triedToSend = false;
  const pdfs = [...(opts.pdfs ?? [])];
  const emit = (event: ChatEvent) => {
    if (event.type === "text") said += event.text;
    if (event.type === "pending" || event.type === "approval" || event.type === "file" || event.type === "allow") cardShown = true;
    opts.emit(event);
  };
  /** The language for the app's own lines: the one chosen under the chat, or else the one the answer is written in. */
  const lineLanguage = () => (opts.context?.reply ? replyScript(opts.context.reply) : scriptLanguage(said));
  // Only what the model is sent carries the note: the checks below still read the owner's own words from the history.
  const note = opts.context?.reply ? `${replyNote(opts.context.reply)}\n` : "";
  const messages: Anthropic.MessageParam[] = opts.history.map((m, i) => ({
    role: m.role,
    content: note && m.role === "user" && i === opts.history.length - 1 ? note + m.content : m.content,
  }));
  let spoke = false;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let breakAdded = false;
      late = "";
      const stream = client.messages.stream(
        {
          model,
          max_tokens: MAX_REPLY_TOKENS,
          system: systemBlocks(opts.now ?? new Date(), opts.context),
          tools: toolbox.tools,
          messages,
          ...(takesEffort(model) ? { output_config: { effort: "medium" as const } } : {}),
        },
        { signal }
      );
      stream.on("text", (delta: string) => {
        if (nudged) return void (late += delta);
        if (spoke && !breakAdded) {
          emit({ type: "text", text: "\n\n" }); // a new paragraph after the "let me check" before the lookup
        }
        breakAdded = true;
        spoke = true;
        emit({ type: "text", text: delta });
      });
      const reply = await stream.finalMessage();

      if (reply.stop_reason === "refusal") {
        emit({ type: "text", text: `${spoke ? "\n\n" : ""}${UNFINISHED.refused[lineLanguage()]}` });
        break;
      }
      if (reply.stop_reason === "max_tokens") {
        emit({ type: "text", text: `\n\n${UNFINISHED.cutShort[lineLanguage()]}` });
        break;
      }
      if (reply.stop_reason !== "tool_use") {
        if (nudged) {
          nothingToSend = reply.content.some((b) => b.type === "text" && /^\W*NOTHING\b/.test(b.text));
          break;
        }
        if (cardShown) break;
        refused = refuses(said);
        if (toolbox.has("make_pdf") && owesPdf(question, said)) owed = "pdf";
        else if (toolbox.has("add_meet_link") && meet.plainly && owesMeet(said, opts.history.map((m) => m.content).join("\n"), looked)) owed = "meet";
        else if (!toolbox.has("send_email") || !(asksToSend(said) || (refused && !triedToSend && wantsSent(question)))) break;
        nudged = true;
        messages.push({ role: "assistant", content: reply.content }, { role: "user", content: NUDGE[owed] });
        continue;
      }

      // The assistant turn goes back exactly as it came (the model's own notes included), then one answer per tool call.
      messages.push({ role: "assistant", content: reply.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of reply.content) {
        if (block.type !== "tool_use") continue;
        if (block.name === "send_email") triedToSend = true;
        const result = await answerToolCall(block, toolbox, secret, emit, pdfs, meet.loosely);
        results.push(result);
        if (typeof result.content === "string") looked += `\n${result.content}`;
        for (const file of opts.files?.splice(0) ?? []) {
          const data = Buffer.from(file.base64, "base64");
          pdfs.push({ name: file.name, sha256: fingerprint(data), size: data.length });
          emit({ type: "file", ...file });
        }
      }
      messages.push({ role: "user", content: results });
      if (nudged && !refused && cardShown) break; // the words were already said; only the email or PDF was missing

      if (round === MAX_TOOL_ROUNDS - 1 && !nudged) {
        emit({ type: "text", text: `\n\n${UNFINISHED.tooManySteps[lineLanguage()]}` });
      }
    }
    const meetOwed = nudged && owed === "meet";
    const madeUp = meetOwed && madeUpMeet(said, opts.history.map((m) => m.content).join("\n"));
    if (refused && nudged && cardShown && late.trim()) emit({ type: "text", text: `\n\n${late.trim()}` });
    // The first words may have spoken as if the link already existed: say what the card below still needs.
    else if (meetOwed && cardShown) emit({ type: "text", text: `\n\n${meetNote(said, true, madeUp, lineLanguage())}` });
    if (nudged && !cardShown && (madeUp || !nothingToSend)) {
      emit({ type: "text", text: `\n\n${owed === "meet" ? meetNote(said, false, madeUp, lineLanguage()) : notReadyLine(said, owed, lineLanguage())}` });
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
  emit: (event: ChatEvent) => void,
  pdfs: Pdf[],
  wantsMeet: boolean
): Promise<Anthropic.ToolResultBlockParam> {
  const name = block.name;
  const given = block.input && typeof block.input === "object" && !Array.isArray(block.input) ? (block.input as Record<string, unknown>) : {};
  const args = name === "create_calendar_event" ? withMeetOption(given, wantsMeet) : given;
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
      if (name === "send_email") return reply(await offerEmail(args, secret, emit, pdfs));
      const { title, lines } = await describeCall(name, args);
      const token = createCallToken(name, args, secret);
      emit({ type: "pending", token, title, lines, expiresInMinutes: PENDING_TTL_S / 60 });
      return reply(
        "NOT DONE YET. The owner has been shown a card with these details and a Confirm button. Nothing changes unless they press it. Tell them what you lined up and that it is waiting for their Confirm. Do not say it is done."
      );
    } catch (e) {
      if (e instanceof NeedsEmailPermission) {
        emit({ type: "allow", url: `${DRAFTS_CONNECT_HREF}&next=/chat` });
        return reply("Google hasn't been asked to let this app send email yet. The owner now sees an Allow button here. Tell them, in their language: press Allow, keep every box ticked on Google's page, and you will carry on by yourself when they are back. Nothing was sent.", true);
      }
      if (e instanceof NotShowable || e instanceof ProposalError || e instanceof GoogleConnectionError) return reply(e.message, true);
      throw e;
    }
  }

  // ---- harmless lookups run straight away ----
  emit({ type: "status", text: statusFor(name) });
  const out = await toolbox.call(name, args);
  return reply(showApprovalButton(out.text, emit), out.isError);
}

/** Some models write a line break as a backslash and an n. Only when there is no real one, so a file path isn't touched. */
const lineBreaks = (body: string) => (body.includes("\n") ? body : body.replace(/(?:\\r)?\\n/g, "\n"));

/** Works out the finished email first, so the card shows, and its token holds, exactly what would be sent. */
async function offerEmail(input: Record<string, unknown>, secret: string, emit: (event: ChatEvent) => void, made: Pdf[]): Promise<string> {
  emit({ type: "status", text: "Writing the email…" });
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : undefined);
  const word = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const prepared = await prepareSend({
    to: list(input.to),
    cc: list(input.cc),
    subject: word(input.subject),
    body: lineBreaks(word(input.body) ?? ""),
    reply_to_message_id: word(input.reply_to_message_id),
  });
  const { warnings } = prepared;
  const attached = choosePdfs(list(input.attach_pdfs) ?? [], made);
  const args = { ...prepared.args, ...(attached.length ? { attach_pdfs: attached.map(attachRef) } : {}) };
  // The words promise a file that isn't there: the owner should see that before it goes.
  if (!attached.length && !args.reply_to_message_id && /\b(attached|enclosed|attachment)\b/i.test(args.body)) {
    warnings.push("The message mentions an attachment, but nothing is attached.");
  }
  if (args.body.length > MAX_EMAIL_CHARS) throw new NotShowable(`The email is too long (${MAX_EMAIL_CHARS} characters at most). Shorten it.`);
  const { title, lines } = await describeCall("send_email", args);
  emit({ type: "pending", token: createCallToken("send_email", args, secret), title, lines, expiresInMinutes: PENDING_TTL_S / 60, email: true, warnings, replyTo: args.reply_to_message_id, attached: attached.map((p) => p.sha256) });
  return JSON.stringify({
    status: "NOT SENT YET. The owner can see this email with a Confirm button.",
    to: args.to,
    subject: args.subject,
    attached: attached.map((p) => p.name),
    warnings,
    next: warnings.length
      ? "Tell the owner who it is addressed to, what it says and the warning, in their language. If you can put the warning right yourself (say, by naming a PDF in attach_pdfs), call send_email again first. Otherwise they must check it and press Confirm. Do not say it is sent."
      : "Tell the owner who it is to, what is attached and everything the email says, translated into the language they speak (they can already see the English, so do not repeat it), then ask whether to send it. They can say \"send it\" or press Confirm. Do not say it is sent.",
  });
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
