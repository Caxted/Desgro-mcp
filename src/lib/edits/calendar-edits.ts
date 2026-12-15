/**
 * Calendar edits: look at one event, propose changing or deleting it, and (only after the owner
 * approved) do it. Nothing in the propose functions writes anything.
 *
 * Guests are never emailed unless the proposal says so, and the owner sees that choice before approving.
 */
import type { calendar_v3 } from "googleapis";
import { calendarClient } from "@/lib/google";
import { TIMEZONE } from "@/lib/dates";
import { toConnectionError } from "@/lib/google-errors";
import { count } from "@/lib/format";
import { ProposalError, StaleError, clip } from "@/lib/edits/errors";
import { guarded, httpStatus } from "@/lib/edits/guard";
import { parseWhen, toIstString, whenText } from "@/lib/edits/times";
import type { Handler, Outcome, Proposed } from "@/lib/edits/types";
import {
  asPayload,
  type CalendarDeletePayload,
  type CalendarUpdatePayload,
  type NewProposal,
  type Preview,
  type PreviewField,
} from "@/lib/proposals";

const SERVICE = "Google Calendar";
export const EVENT_ID = /^[A-Za-z0-9_-]{1,1024}$/;
const MAX_EVENT_MS = 31 * 24 * 60 * 60 * 1000;

type GEvent = calendar_v3.Schema$Event;

const calendarId = () => process.env.GOOGLE_CALENDAR_ID || "primary";

const startOf = (e: GEvent) => e.start?.dateTime ?? e.start?.date ?? "";
const endOf = (e: GEvent) => e.end?.dateTime ?? e.end?.date ?? "";
const isAllDay = (e: GEvent) => Boolean(e.start?.date && !e.start?.dateTime);
const titleOf = (e: GEvent) => e.summary || "(no title)";

// ---------- reading ----------

/** The event as it is right now. Plain-language errors for "not found" and "already deleted". */
async function liveEvent(eventId: string): Promise<GEvent> {
  if (!EVENT_ID.test(eventId)) {
    throw new ProposalError("That isn't a calendar event id. Get one from get_today_schedule or get_upcoming_events.");
  }
  let event: GEvent;
  try {
    event = (await calendarClient().events.get({ calendarId: calendarId(), eventId })).data;
  } catch (e) {
    const status = httpStatus(e);
    if (status === 404 || status === 410) {
      throw new ProposalError(
        "There is no calendar event with that id (it may have been deleted). Get a current one from get_today_schedule or get_upcoming_events.",
        "That event no longer exists (it may have been deleted), so nothing was changed. Ask the assistant to prepare the change again."
      );
    }
    throw toConnectionError(e, SERVICE);
  }
  if (event.status === "cancelled") {
    throw new ProposalError("That calendar event was already deleted.");
  }
  return event;
}

export type EventDetails = {
  id: string;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  when: string;
  location: string;
  description: string;
  description_truncated: boolean;
  guest_count: number;
  guests: { email: string; response: string; is_me: boolean }[];
  organizer: { email: string; is_me: boolean };
  repeats: boolean;
  meet_link: string;
  link: string;
};

/** Everything about one event, for the assistant to read before proposing a change. */
export async function getEventDetails(eventId: string): Promise<EventDetails> {
  const e = await guarded(SERVICE, () => liveEvent(eventId));
  const description = e.description ?? "";
  const guests = e.attendees ?? [];
  return {
    id: e.id ?? eventId,
    title: titleOf(e),
    start: startOf(e),
    end: endOf(e),
    all_day: isAllDay(e),
    when: whenText(startOf(e), endOf(e)),
    location: e.location ?? "",
    description: description.slice(0, 3000),
    description_truncated: description.length > 3000,
    guest_count: guests.length,
    guests: guests.slice(0, 25).map((g) => ({
      email: g.email ?? "",
      response: g.responseStatus ?? "needsAction",
      is_me: Boolean(g.self),
    })),
    organizer: { email: e.organizer?.email ?? "", is_me: Boolean(e.organizer?.self) },
    repeats: Boolean(e.recurringEventId || e.recurrence?.length),
    meet_link: e.hangoutLink ?? "",
    link: e.htmlLink ?? "",
  };
}

// ---------- proposing ----------

export type CalendarUpdateInput = {
  event_id: string;
  title?: string;
  start_iso?: string;
  end_iso?: string;
  description?: string;
  location?: string;
  notify_guests?: boolean;
  note?: string;
};

function badTime(field: string): ProposalError {
  return new ProposalError(
    `${field} isn't a date and time I can read. Use a form like 2026-12-15T15:00:00 (India time) or 2026-12-15T15:00:00+05:30.`
  );
}

/** Works out what would really change, ignoring anything that is already the case. */
function buildChanges(live: GEvent, input: CalendarUpdateInput): CalendarUpdatePayload["changes"] {
  const changes: CalendarUpdatePayload["changes"] = {};

  if (input.title !== undefined) {
    const title = input.title.trim();
    if (!title) throw new ProposalError("The title can't be empty.");
    if (title.length > 300) throw new ProposalError("The title is too long (300 characters at most).");
    if (title !== (live.summary ?? "")) changes.title = title;
  }
  if (input.description !== undefined) {
    if (input.description.length > 4000) throw new ProposalError("The description is too long (4,000 characters at most).");
    if (input.description !== (live.description ?? "")) changes.description = input.description;
  }
  if (input.location !== undefined) {
    if (input.location.length > 500) throw new ProposalError("The location is too long (500 characters at most).");
    if (input.location !== (live.location ?? "")) changes.location = input.location;
  }

  if (input.start_iso !== undefined || input.end_iso !== undefined) {
    if (isAllDay(live)) {
      throw new ProposalError(
        "This is an all-day event, so its date can't be changed here yet. You can still change its title, description or location."
      );
    }
    const currentStart = Date.parse(startOf(live));
    const currentEnd = Date.parse(endOf(live));
    let start = currentStart;
    let end = currentEnd;
    if (input.start_iso !== undefined) {
      const ms = parseWhen(input.start_iso);
      if (ms === null) throw badTime("start_iso");
      start = ms;
    }
    if (input.end_iso !== undefined) {
      const ms = parseWhen(input.end_iso);
      if (ms === null) throw badTime("end_iso");
      end = ms;
    } else {
      end = start + (currentEnd - currentStart); // moving the start keeps the event the same length
    }
    if (end <= start) throw new ProposalError("The end has to be after the start.");
    if (end - start > MAX_EVENT_MS) throw new ProposalError("An event can't be longer than 31 days.");
    if (start !== currentStart || end !== currentEnd) {
      changes.start = toIstString(start);
      changes.end = toIstString(end);
    }
  }

  if (Object.keys(changes).length === 0) {
    throw new ProposalError("Nothing would change: the event already has those details.");
  }
  return changes;
}

/** Looks the event up, works out the change and fingerprints the event. Writes nothing. */
export async function proposeCalendarUpdate(input: CalendarUpdateInput): Promise<Proposed> {
  if (
    input.title === undefined &&
    input.start_iso === undefined &&
    input.end_iso === undefined &&
    input.description === undefined &&
    input.location === undefined
  ) {
    throw new ProposalError("Say what to change: title, start_iso, end_iso, description or location.");
  }
  const live = await guarded(SERVICE, () => liveEvent(input.event_id));
  const proposal: NewProposal = {
    kind: "calendar_update",
    eventId: input.event_id,
    baseline: live.etag ?? "",
    changes: buildChanges(live, input),
    notify: input.notify_guests === true,
    ...(input.note ? { note: clip(input.note, 300) } : {}),
  };
  return { proposal, preview: calendarUpdate.preview(asPayload<CalendarUpdatePayload>(proposal), live) };
}

export async function proposeCalendarDelete(input: {
  event_id: string;
  notify_guests?: boolean;
  note?: string;
}): Promise<Proposed> {
  const live = await guarded(SERVICE, () => liveEvent(input.event_id));
  const proposal: NewProposal = {
    kind: "calendar_delete",
    eventId: input.event_id,
    baseline: live.etag ?? "",
    notify: input.notify_guests === true,
    ...(input.note ? { note: clip(input.note, 300) } : {}),
  };
  return { proposal, preview: calendarDelete.preview(asPayload<CalendarDeletePayload>(proposal), live) };
}

// ---------- shared pieces ----------

function guestWarning(live: GEvent, notify: boolean, verb: string): string[] {
  const guests = (live.attendees ?? []).filter((g) => !g.self && !g.organizer);
  if (guests.length === 0) return [];
  return [
    notify
      ? `${count(guests.length, "guest")} will get an email about this ${verb}.`
      : `${count(guests.length, "guest")} on this event won't be emailed about this ${verb}.`,
  ];
}

function repeatWarning(live: GEvent, action: "change" | "delete"): string[] {
  if (live.recurrence?.length) {
    return [
      action === "delete"
        ? "This event repeats. Deleting it removes every occurrence."
        : "This event repeats. The change applies to every occurrence.",
    ];
  }
  if (live.recurringEventId) {
    return [
      action === "delete"
        ? "This event repeats. Only this one occurrence is deleted, not the whole series."
        : "This event repeats. Only this one occurrence changes, not the whole series.",
    ];
  }
  return [];
}

const STALE_MESSAGE =
  "This event was changed after the change was proposed, so applying it could undo someone's edit. Nothing was changed. Ask for the change again.";

async function writeCalendar<T>(live: GEvent, call: (headers: Record<string, string>) => Promise<T>): Promise<T> {
  try {
    return await call(live.etag ? { "If-Match": live.etag } : {});
  } catch (e) {
    const status = httpStatus(e);
    if (status === 412) throw new StaleError(STALE_MESSAGE);
    if (status === 404 || status === 410) throw new ProposalError("That event no longer exists, so nothing was changed.");
    throw toConnectionError(e, SERVICE);
  }
}

// ---------- the update handler ----------

export const calendarUpdate: Handler<CalendarUpdatePayload, GEvent> = {
  staleMessage: STALE_MESSAGE,
  read: (p) => guarded(SERVICE, () => liveEvent(p.eventId)),
  baseline: (live) => live.etag ?? "",

  preview(p, live): Preview {
    const c = p.changes;
    const fields: PreviewField[] = [];
    const parts: string[] = [];
    if (c.title !== undefined) {
      fields.push({ label: "Title", before: titleOf(live), after: c.title });
      parts.push("the title");
    }
    if (c.start !== undefined || c.end !== undefined) {
      fields.push({
        label: "When",
        before: whenText(startOf(live), endOf(live)),
        after: whenText(c.start ?? startOf(live), c.end ?? endOf(live)),
      });
      parts.push("the time");
    }
    if (c.location !== undefined) {
      fields.push({ label: "Location", before: live.location ?? "", after: c.location });
      parts.push("the location");
    }
    if (c.description !== undefined) {
      fields.push({ label: "Description", before: live.description ?? "", after: c.description });
      parts.push("the description");
    }
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
    return {
      area: "calendar",
      action: "update",
      title: "Change a calendar event",
      subject: titleOf(live),
      summary: `Change ${list} of "${clip(titleOf(live), 80)}".`,
      confirmLabel: "Approve change",
      destructive: false,
      fields,
      blocks: [],
      warnings: [...repeatWarning(live, "change"), ...guestWarning(live, p.notify, "change")],
      note: p.note,
    };
  },

  async write(p, live): Promise<Outcome> {
    const c = p.changes;
    const body: GEvent = {};
    if (c.title !== undefined) body.summary = c.title;
    if (c.description !== undefined) body.description = c.description;
    if (c.location !== undefined) body.location = c.location;
    if (c.start !== undefined) body.start = { dateTime: c.start, timeZone: TIMEZONE };
    if (c.end !== undefined) body.end = { dateTime: c.end, timeZone: TIMEZONE };

    const res = await writeCalendar(live, (headers) =>
      calendarClient().events.patch(
        { calendarId: calendarId(), eventId: p.eventId, sendUpdates: p.notify ? "all" : "none", requestBody: body },
        { headers }
      )
    );
    return {
      title: "Event updated",
      message: `"${clip(res.data.summary ?? titleOf(live), 80)}" has been updated${p.notify ? " and the guests were emailed" : ""}.`,
      link: res.data.htmlLink ? { label: "Open in Google Calendar", href: res.data.htmlLink } : undefined,
    };
  },
};

// ---------- the delete handler ----------

export const calendarDelete: Handler<CalendarDeletePayload, GEvent> = {
  staleMessage: STALE_MESSAGE,
  read: (p) => guarded(SERVICE, () => liveEvent(p.eventId)),
  baseline: (live) => live.etag ?? "",

  preview(p, live): Preview {
    const fields: PreviewField[] = [
      { label: "Title", before: titleOf(live) },
      { label: "When", before: whenText(startOf(live), endOf(live)) },
    ];
    if (live.location) fields.push({ label: "Location", before: live.location });
    const guests = (live.attendees ?? []).length;
    if (guests > 0) fields.push({ label: "Guests", before: count(guests, "guest") });
    return {
      area: "calendar",
      action: "delete",
      title: "Delete a calendar event",
      subject: titleOf(live),
      summary: `Delete "${clip(titleOf(live), 80)}" (${whenText(startOf(live), endOf(live))}).`,
      confirmLabel: "Delete event",
      destructive: true,
      fields,
      blocks: live.description ? [{ label: "Description", text: live.description.slice(0, 1500) }] : [],
      warnings: [...repeatWarning(live, "delete"), ...guestWarning(live, p.notify, "deletion")],
      note: p.note,
    };
  },

  async write(p, live): Promise<Outcome> {
    await writeCalendar(live, (headers) =>
      calendarClient().events.delete(
        { calendarId: calendarId(), eventId: p.eventId, sendUpdates: p.notify ? "all" : "none" },
        { headers }
      )
    );
    return {
      title: "Event deleted",
      message: `"${clip(titleOf(live), 80)}" has been deleted from your calendar.${p.notify ? " The guests were emailed." : ""}`,
    };
  },
};
