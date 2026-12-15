/**
 * Collects what the reminder rules need from Google, for callers that have no page to borrow data from
 * (the MCP tool and the browser-alert endpoint). Each source is fetched on its own, so one that's down
 * (say Gmail isn't connected) leaves the others working and is reported in `unavailable` instead of failing.
 */
import { getEventsForToday } from "@/lib/calendar";
import { listFollowupsDue, listTasks } from "@/lib/domain";
import { emailsNeedingReply } from "@/lib/gmail";
import { buildReminders, summarizeReminders, type Reminder } from "@/lib/reminders";
import type { NeedsReplyItem } from "@/lib/gmail-parse";

export type GatheredReminders = {
  reminders: Reminder[];
  summary: string;
  /** Sources that couldn't be read, in plain words. Empty when everything answered. */
  unavailable: string[];
};

function why(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  if (/tracker sheet isn't set up|GOOGLE_SHEET_ID is not set/i.test(message)) return "the tracker sheet isn't set up yet";
  return message.replace(/\s+/g, " ").slice(0, 160);
}

export async function gatherReminders(
  opts: {
    now?: Date;
    leadMinutes?: number;
    limit?: number;
    /** Only the calendar: cheap enough to ask every minute. */
    meetingsOnly?: boolean;
    includeEmails?: boolean;
  } = {}
): Promise<GatheredReminders> {
  const now = opts.now ?? new Date();
  const unavailable: string[] = [];

  async function source<T>(name: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (e) {
      unavailable.push(`${name}: ${why(e)}`);
      return undefined;
    }
  }

  const everything = !opts.meetingsOnly;
  const [events, tasks, followups, mail] = await Promise.all([
    source("calendar", () => getEventsForToday()),
    everything ? source("tasks", () => listTasks({ status: "all" })) : undefined,
    everything ? source("follow-ups", () => listFollowupsDue(1)) : undefined,
    everything && opts.includeEmails !== false
      ? source("inbox", () => emailsNeedingReply({ days: 7, max: 8 }))
      : undefined,
  ]);

  const reminders = buildReminders(
    {
      now,
      events: events ?? [],
      tasks: tasks ?? [],
      followups: followups ?? [],
      waiting: (mail?.items ?? []) as NeedsReplyItem[],
    },
    { leadMinutes: opts.leadMinutes, limit: opts.limit }
  );
  return { reminders, summary: summarizeReminders(reminders), unavailable };
}
