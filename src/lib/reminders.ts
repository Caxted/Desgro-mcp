/**
 * "What needs you right now": the rules that turn today's calendar, your tasks and follow-ups, and the
 * emails waiting on you into a short, ordered list. Pure functions (no Google, no clock except the `now`
 * you pass in), so the dashboard, the browser alerts and the MCP tool all give the same answer and the
 * rules can be tested exactly.
 *
 * Times are India time (the app's time zone). Text that came from other people (event titles, email
 * subjects) is only ever shown as plain text.
 */
import { TIMEZONE } from "@/lib/dates";
import type { RowWithClient } from "@/lib/domain";
import { count, shortDate, startTime, waiting } from "@/lib/format";
import type { NeedsReplyItem } from "@/lib/gmail-parse";

/** A meeting counts as "soon" this many minutes before it starts. */
export const MEETING_LEAD_MINUTES = 15;
/** An email is worth a nudge once it has waited this long. */
export const EMAIL_NUDGE_DAYS = 2;
const MAX_EMAILS = 3;
const DEFAULT_LIMIT = 12;
/** With no end time on an event, treat it as "on now" for this long after it starts. */
const UNKNOWN_END_MINUTES = 10;
/** A calendar event named like this is a reminder the owner asked for ("Reminder: Call Ravi"), not a meeting. */
export const REMINDER_TITLE = /^\s*reminder\s*[:\-–—]\s*/i;
/** A reminder is announced from this long before its time (the checks are 5 minutes apart)... */
const REMINDER_EARLY_MS = 2.5 * 60_000;
/** ...and for this long after it, in case a check was missed. */
const REMINDER_LATE_MS = 30 * 60_000;

export type ReminderKind =
  | "meeting_soon"
  | "meeting_now"
  | "reminder"
  | "task_overdue"
  | "followup_overdue"
  | "task_due_today"
  | "followup_due"
  | "email_waiting";

export type Urgency = "high" | "medium" | "low";

export type Reminder = {
  /** Stable for the same thing, so a pop-up isn't shown twice. A rescheduled meeting gets a new id. */
  id: string;
  kind: ReminderKind;
  urgency: Urgency;
  /** One plain sentence, used in notifications and summaries. */
  headline: string;
  /** Short badge text: "In 10 min", "Overdue", "Due today", "Waiting 3 days". */
  label: string;
  /** The thing itself: the meeting, task, follow-up or email subject. */
  title: string;
  /** Context line: "Task · Brightside · was due 14 Dec". */
  detail: string;
  href?: string;
  /** "Join" for a meeting link, otherwise "Open". Only present with `href`. */
  actionLabel?: string;
  /** Worth a pop-up when nobody is looking at the dashboard: a meeting about to start, or a reminder whose time has come. */
  notify: boolean;
};

export type EventLike = {
  id: string;
  title: string;
  start: string;
  end: string;
  all_day?: boolean;
  meet_link?: string;
  link?: string;
  guests?: number;
};

export type ReminderInput = {
  now?: Date;
  events?: EventLike[];
  tasks?: RowWithClient[];
  followups?: RowWithClient[];
  waiting?: NeedsReplyItem[];
};

export type ReminderOptions = { leadMinutes?: number; limit?: number };

// ---------- small helpers ----------

/** Today's date (YYYY-MM-DD) in India, for the given moment. */
export function istDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function clip(text: string, max = 100): string {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const dot = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(" · ");

const URGENCY_RANK: Record<Urgency, number> = { high: 0, medium: 1, low: 2 };
const KIND_RANK: Record<ReminderKind, number> = {
  meeting_soon: 0,
  reminder: 1,
  meeting_now: 2,
  task_overdue: 3,
  followup_overdue: 4,
  task_due_today: 5,
  followup_due: 6,
  email_waiting: 7,
};

// ---------- the rules ----------

function meetingReminders(events: EventLike[], now: Date, lead: number): Reminder[] {
  const t = now.getTime();
  const out: Reminder[] = [];
  for (const e of events) {
    if (e.all_day) continue;
    const start = Date.parse(e.start);
    if (Number.isNaN(start)) continue;
    const end = e.end ? Date.parse(e.end) : NaN;
    const title = clip(e.title || "(no title)");
    const detail = dot("Meeting", startTime(e.start), e.guests ? count(e.guests, "guest") : "");
    const href = e.meet_link || e.link || undefined;
    const hasMeet = Boolean(e.meet_link);
    const base = { title, detail, ...(href ? { href, actionLabel: hasMeet ? "Join" : "Open" } : {}) };
    const id = `meeting:${e.id || title}:${e.start}`;

    if (REMINDER_TITLE.test(e.title ?? "")) {
      const reminder = timedReminder(e, start, t, lead);
      if (reminder) out.push(reminder);
      continue;
    }

    if (start > t) {
      const minutes = Math.ceil((start - t) / 60000);
      if (minutes <= lead) {
        out.push({
          ...base,
          id,
          kind: "meeting_soon",
          urgency: "high",
          headline: `${title} starts in ${minutes} min`,
          label: `In ${minutes} min`,
          notify: true,
        });
      }
    } else if (Number.isNaN(end) ? t - start < UNKNOWN_END_MINUTES * 60000 : t < end) {
      out.push({
        ...base,
        id: `${id}:now`,
        kind: "meeting_now",
        urgency: "medium",
        headline: `${title} is on now`,
        label: "On now",
        notify: false,
      });
    }
  }
  return out;
}

/** A reminder at its time: listed shortly before, and worth a pop-up when the time comes. */
function timedReminder(e: EventLike, start: number, t: number, lead: number): Reminder | null {
  const due = t >= start - REMINDER_EARLY_MS && t < start + REMINDER_LATE_MS;
  const minutes = Math.ceil((start - t) / 60000);
  if (!due && (start <= t || minutes > lead)) return null;
  const title = clip(e.title.replace(REMINDER_TITLE, "")) || "Reminder";
  const href = e.meet_link || e.link || undefined;
  return {
    id: `reminder:${e.id || title}:${e.start}`,
    kind: "reminder",
    urgency: due ? "high" : "medium",
    headline: `Reminder: ${title}`,
    label: due ? "Now" : `In ${minutes} min`,
    title,
    detail: dot("Reminder", startTime(e.start)),
    ...(href ? { href, actionLabel: e.meet_link ? "Join" : "Open" } : {}),
    notify: due,
  };
}

function taskReminders(tasks: RowWithClient[], today: string): Reminder[] {
  const out: Reminder[] = [];
  for (const task of tasks) {
    const due = task.due_date ?? "";
    if (task.status === "done" || !YMD.test(due) || due > today) continue;
    const title = clip(task.title || "(untitled task)");
    const client = task.client_name || "";
    const overdue = due < today;
    const highPriority = task.priority === "high";
    out.push({
      id: `task:${task.id || title}:${due}`,
      kind: overdue ? "task_overdue" : "task_due_today",
      urgency: overdue || highPriority ? "high" : "medium",
      headline: `${overdue ? "Task overdue" : "Task due today"}: ${title}`,
      label: overdue ? "Overdue" : "Due today",
      title,
      detail: dot("Task", client, overdue ? `was due ${shortDate(due)}` : highPriority ? "high priority" : ""),
      notify: false,
    });
  }
  return out;
}

function followupReminders(followups: RowWithClient[], today: string): Reminder[] {
  const out: Reminder[] = [];
  for (const f of followups) {
    const due = f.due_date ?? "";
    if (!YMD.test(due) || due > today) continue;
    const title = clip(f.note || "(no note)");
    const client = f.client_name || "";
    const overdue = due < today;
    out.push({
      id: `followup:${f.id || title}:${due}`,
      kind: overdue ? "followup_overdue" : "followup_due",
      urgency: overdue ? "high" : "medium",
      headline: `${overdue ? "Follow-up overdue" : "Follow-up due today"}: ${title}${client ? ` (${client})` : ""}`,
      label: overdue ? "Overdue" : "Due today",
      title,
      detail: dot("Follow-up", client, overdue ? `was due ${shortDate(due)}` : ""),
      notify: false,
    });
  }
  return out;
}

function emailReminders(items: NeedsReplyItem[]): Reminder[] {
  return items
    .filter((m) => m.waiting_days >= EMAIL_NUDGE_DAYS)
    .slice(0, MAX_EMAILS)
    .map((m) => {
      const who = m.from.name || m.from.email || "Someone";
      const subject = clip(m.subject || "(no subject)");
      return {
        id: `email:${m.thread_id || m.message_id}`,
        kind: "email_waiting" as const,
        urgency: m.waiting_days >= 4 ? ("medium" as const) : ("low" as const),
        headline: `${who} has waited ${waiting(m.waiting_days)} for a reply: ${subject}`,
        label: `Waiting ${waiting(m.waiting_days)}`,
        title: subject,
        detail: dot("Email", `from ${who}`),
        ...(m.link ? { href: m.link, actionLabel: "Open" } : {}),
        notify: false,
      };
    });
}

/** Everything that needs attention, most urgent first. */
export function buildReminders(input: ReminderInput, opts: ReminderOptions = {}): Reminder[] {
  const now = input.now ?? new Date();
  const lead = Math.min(120, Math.max(1, Math.round(opts.leadMinutes ?? MEETING_LEAD_MINUTES)));
  const limit = Math.max(1, opts.limit ?? DEFAULT_LIMIT);
  const today = istDate(now);

  const all = [
    ...meetingReminders(input.events ?? [], now, lead),
    ...taskReminders(input.tasks ?? [], today),
    ...followupReminders(input.followups ?? [], today),
    ...emailReminders(input.waiting ?? []),
  ];
  all.sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || KIND_RANK[a.kind] - KIND_RANK[b.kind]);
  return all.slice(0, limit);
}

/** One sentence for a chat message or a digest. */
export function summarizeReminders(reminders: Reminder[]): string {
  if (reminders.length === 0) return "Nothing needs your attention right now.";
  const top = reminders.slice(0, 3).map((r) => r.headline);
  const more = reminders.length - top.length;
  return `${count(reminders.length, "thing")} ${reminders.length === 1 ? "needs" : "need"} your attention: ${top.join("; ")}${more > 0 ? `; and ${more} more` : ""}.`;
}
