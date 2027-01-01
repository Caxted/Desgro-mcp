import { randomBytes } from "node:crypto";
import * as domain from "@/lib/domain";
import { getEventDetails } from "@/lib/edits/calendar-edits";
import { clip } from "@/lib/edits/errors";
import { parseWhen, toIstString, whenText } from "@/lib/edits/times";
import { refName } from "@/lib/chat/attach";
import { claimProposal } from "@/lib/proposals";
import { signToken, verifyToken } from "@/lib/session";

/**
 * The assistant never changes anything on its own say-so. When it wants to run a tool that isn't read-only
 * (add a task, log a follow-up, put an event on the calendar...), the app shows the owner a card with every
 * detail and a Confirm button. The card carries a signed, single-use, 30-minute token that holds exactly what
 * was shown. Pressing Confirm sends the token back, and only then is the tool run, with those exact details.
 *
 * (Edits to existing things, such as moving an event or changing cells, go through the older approval
 * page instead, because they need a before/after view.)
 */

export const PENDING_TTL_S = 30 * 60;
/** One detail longer than this isn't shown in full, so it isn't accepted: the owner must see what they approve. */
export const MAX_VALUE_CHARS = 500;
const MAX_ARGS = 12;

export type Line = { label: string; value: string };
export type PendingCard = { token: string; title: string; lines: Line[]; expiresInMinutes: number };

type CallData = { v: 1; jti: string; tool: string; args: Record<string, unknown> };
export type StampedCall = CallData & { iat: number; exp: number };

/** Why a request to change something can't even be shown for confirmation. */
export class NotShowable extends Error {}

// ---------- the signed token ----------

export function createCallToken(tool: string, args: Record<string, unknown>, secret: string, nowMs: number = Date.now()): string {
  const data: CallData = { v: 1, jti: randomBytes(12).toString("base64url"), tool, args };
  return signToken("toolcall", data, secret, PENDING_TTL_S, nowMs);
}

export function readCallToken(token: unknown, secret: string | null, nowMs: number = Date.now()): StampedCall | null {
  if (!secret || typeof token !== "string") return null;
  const data = verifyToken<CallData>("toolcall", token, secret, nowMs);
  if (!data || data.v !== 1 || typeof data.jti !== "string" || typeof data.tool !== "string") return null;
  if (!data.args || typeof data.args !== "object" || Array.isArray(data.args)) return null;
  return data;
}

/** One press, one run. Shares the store (and so the "works once on every server" guarantee) with approval links. */
export const claimCall = (call: StampedCall, nowMs: number = Date.now()) => claimProposal(call.jti, call.exp * 1000, nowMs);

// ---------- what the owner sees ----------

const TITLES: Record<string, string> = {
  add_task: "Add a task",
  complete_task: "Mark a task as done",
  add_client: "Add a client",
  log_followup: "Add a follow-up",
  complete_followup: "Mark a follow-up as done",
  create_calendar_event: "Add a calendar event",
  add_meet_link: "Add a Google Meet link",
  send_email: "Send this email",
};

const LABELS: Record<string, string> = {
  title: "Title",
  client: "Client",
  due_date: "Due",
  priority: "Priority",
  name: "Name",
  company: "Company",
  status: "Status",
  contact: "Contact",
  notes: "Notes",
  note: "Note",
  description: "Details",
  task_id: "Task",
  followup_id: "Follow-up",
  start_iso: "Starts",
  end_iso: "Ends",
  add_meet_link: "Google Meet link",
};

const prettyLabel = (key: string) => LABELS[key] ?? key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function plain(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  return JSON.stringify(value);
}

/** Best effort: the title of the task or follow-up behind an id, so the card says more than "t12". */
async function nameOf(tool: string, id: string): Promise<string | null> {
  try {
    if (tool === "complete_task") return (await domain.listTasks({ status: "all" })).find((t) => t.id === id)?.title ?? null;
    if (tool === "complete_followup") {
      const f = (await domain.listFollowupsDue(-1)).find((x) => x.id === id);
      return f ? `${f.client_name}: ${f.note}` : null;
    }
  } catch {
    /* the card still works without the name */
  }
  return null;
}

/** Builds the card text from the real arguments, so what is shown is what will run. */
export async function describeCall(tool: string, args: Record<string, unknown>): Promise<{ title: string; lines: Line[] }> {
  if (tool === "send_email") {
    // Shown whole, however long: its length is limited where the email is prepared.
    const list = (v: unknown) => (Array.isArray(v) ? v.join(", ") : "");
    const lines = [
      { label: "To", value: list(args.to) },
      { label: "Cc", value: list(args.cc) },
      { label: "Subject", value: plain(args.subject ?? "") },
      { label: "Message", value: plain(args.body ?? "") },
      { label: "Attached", value: Array.isArray(args.attach_pdfs) ? args.attach_pdfs.map((r) => refName(String(r))).join("\n") : "" },
    ];
    return { title: TITLES[tool], lines: lines.filter((l) => l.value) };
  }
  if (tool === "add_meet_link") {
    // The card names the event, not its id. An event that has a link already needs no card.
    const event = await getEventDetails(plain(args.event_id ?? ""));
    if (event.meet_link) throw new NotShowable(`That event already has a Google Meet link: ${event.meet_link}`);
    return {
      title: TITLES[tool],
      lines: [
        { label: "Event", value: clip(event.title, 200) },
        { label: "When", value: event.when },
        { label: "Google Meet link", value: "Yes" },
      ].filter((l) => l.value),
    };
  }
  const entries =Object.entries(args).filter(([, v]) => v !== undefined && v !== null && plain(v) !== "");
  if (entries.length > MAX_ARGS) throw new NotShowable("That has too many details to show for confirmation.");
  for (const [key, value] of entries) {
    if (plain(value).length > MAX_VALUE_CHARS) {
      throw new NotShowable(`The "${prettyLabel(key)}" is too long to show for confirmation (over ${MAX_VALUE_CHARS} characters). Shorten it.`);
    }
  }

  const lines: Line[] = [];
  const start = typeof args.start_iso === "string" ? args.start_iso : "";
  const end = typeof args.end_iso === "string" ? args.end_iso : "";
  const startMs = start ? parseWhen(start) : null;
  const endMs = end ? parseWhen(end) : null;

  for (const [key, value] of entries) {
    if (tool === "create_calendar_event" && (key === "start_iso" || key === "end_iso")) {
      if (key === "start_iso") {
        // "Mon 14 Dec · 10:00 – 10:30 AM": one line, India time, instead of two raw timestamps.
        const when = startMs !== null && endMs !== null ? whenText(toIstString(startMs), toIstString(endMs)) : "";
        lines.push({ label: "When", value: when || `${start} to ${end}` });
      }
      continue;
    }
    if (key === "task_id" || key === "followup_id") {
      const name = await nameOf(tool, plain(value));
      lines.push({ label: prettyLabel(key), value: name ?? plain(value) });
      continue;
    }
    lines.push({ label: prettyLabel(key), value: plain(value) });
  }
  return { title: TITLES[tool] ?? "Make a change", lines };
}

/** A sentence for "it worked", in plain words. */
export function doneMessage(tool: string, args: Record<string, unknown>): string {
  const text = (k: string) => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
  switch (tool) {
    case "add_task":
      return `Task added: ${text("title")}`;
    case "complete_task":
      return "Task marked as done.";
    case "add_client":
      return `Client added: ${text("name")}`;
    case "log_followup":
      return `Follow-up added for ${text("client")}.`;
    case "complete_followup":
      return "Follow-up marked as done.";
    case "create_calendar_event":
      return `Event added: ${text("title")}`;
    case "add_meet_link":
      return "Google Meet link added.";
    case "send_email":
      return `Email sent to ${Array.isArray(args.to) ? args.to.join(", ") : "them"}.`;
    default:
      return "Done.";
  }
}
