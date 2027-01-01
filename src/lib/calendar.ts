import { randomUUID } from "node:crypto";
import { calendarClient } from "@/lib/google";
import { TIMEZONE, todayIST } from "@/lib/dates";

function calendarId() {
  return process.env.GOOGLE_CALENDAR_ID || "primary";
}

export async function getEventsForToday() {
  const today = todayIST();
  const timeMin = `${today}T00:00:00+05:30`;
  const timeMax = `${today}T23:59:59+05:30`;
  const cal = calendarClient();
  const res = await cal.events.list({
    calendarId: calendarId(),
    timeMin,
    timeMax,
    singleEvents: true,
    orderBy: "startTime",
  });
  return (res.data.items ?? []).map(simplifyEvent);
}

export async function getUpcomingEvents(days: number) {
  const now = new Date();
  const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const cal = calendarClient();
  const res = await cal.events.list({
    calendarId: calendarId(),
    timeMin: now.toISOString(),
    timeMax: until.toISOString(),
    singleEvents: true,
    orderBy: "startTime",
  });
  return (res.data.items ?? []).map(simplifyEvent);
}

/** Events that already happened in the last N days (newest last). Used to put a name to past Meet calls. */
export async function getPastEvents(days: number) {
  const now = new Date();
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const cal = calendarClient();
  const res = await cal.events.list({
    calendarId: calendarId(),
    timeMin: since.toISOString(),
    timeMax: now.toISOString(),
    singleEvents: true,
    orderBy: "startTime",
    maxResults: 250,
  });
  return (res.data.items ?? []).map(simplifyEvent);
}

export async function createCalendarEvent(input: {
  title: string;
  start_iso: string;
  end_iso: string;
  description?: string;
  /** Also create a Google Meet video call for the event and put its link on it. */
  add_meet_link?: boolean;
}) {
  const cal = calendarClient();
  const res = await cal.events.insert({
    calendarId: calendarId(),
    // Google only creates the video call when it is told which version of conference data we speak.
    ...(input.add_meet_link ? { conferenceDataVersion: 1 } : {}),
    requestBody: {
      summary: input.title,
      description: input.description,
      start: { dateTime: input.start_iso, timeZone: TIMEZONE },
      end: { dateTime: input.end_iso, timeZone: TIMEZONE },
      ...(input.add_meet_link ? { conferenceData: newMeet() } : {}),
    },
  });
  return simplifyEvent(input.add_meet_link ? await withMeetLink(cal, res.data) : res.data);
}

/** Puts a Google Meet video call on an event that is already there. An event that has one keeps it. */
export async function addMeetLink(eventId: string) {
  const cal = calendarClient();
  const which = { calendarId: calendarId(), eventId };
  const current = (await cal.events.get(which)).data;
  if (current.status === "cancelled") throw new Error("That calendar event was already deleted.");
  if (simplifyEvent(current).meet_link) return simplifyEvent(current);
  const res = await cal.events.patch({
    ...which,
    conferenceDataVersion: 1,
    sendUpdates: "none", // guests are not emailed about it
    requestBody: { conferenceData: newMeet() },
  });
  return simplifyEvent(await withMeetLink(cal, res.data));
}

const newMeet = () => ({
  createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } },
});

/** How long to wait, each time, for a video call that Google is still making. */
const MEET_WAITS_MS = [600, 1200, 2000];

/**
 * Google sometimes makes the video call a moment after it saves the event. Looks again a few times for its link.
 * The event is saved by now, so nothing here may fail: without a link it is returned as it is.
 */
async function withMeetLink(cal: ReturnType<typeof calendarClient>, saved: Parameters<typeof simplifyEvent>[0]) {
  let event = saved;
  for (const wait of MEET_WAITS_MS) {
    if (!event.id || simplifyEvent(event).meet_link || event.conferenceData?.createRequest?.status?.statusCode !== "pending") break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      event = (await cal.events.get({ calendarId: calendarId(), eventId: event.id })).data;
    } catch {
      break;
    }
  }
  return event;
}

function simplifyEvent(e: {
  id?: string | null;
  summary?: string | null;
  start?: { dateTime?: string | null; date?: string | null } | null;
  end?: { dateTime?: string | null; date?: string | null } | null;
  htmlLink?: string | null;
  hangoutLink?: string | null;
  location?: string | null;
  attendees?: unknown[] | null;
  conferenceData?: {
    entryPoints?: { entryPointType?: string | null; uri?: string | null }[] | null;
    createRequest?: { status?: { statusCode?: string | null } | null } | null;
  } | null;
}) {
  const meet =
    e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? "";
  return {
    id: e.id ?? "",
    title: e.summary ?? "(no title)",
    start: e.start?.dateTime ?? e.start?.date ?? "",
    end: e.end?.dateTime ?? e.end?.date ?? "",
    link: e.htmlLink ?? "",
    // Added for the new dashboard (existing fields above are unchanged).
    meet_link: meet,
    location: e.location ?? "",
    guests: e.attendees?.length ?? 0,
    all_day: Boolean(e.start?.date && !e.start?.dateTime),
  };
}
