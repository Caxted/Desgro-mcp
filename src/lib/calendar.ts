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
      ...(input.add_meet_link
        ? {
            conferenceData: {
              createRequest: {
                requestId: randomUUID(),
                conferenceSolutionKey: { type: "hangoutsMeet" },
              },
            },
          }
        : {}),
    },
  });
  return simplifyEvent(res.data);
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
  conferenceData?: { entryPoints?: { entryPointType?: string | null; uri?: string | null }[] | null } | null;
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
