// Stand-in for src/lib/calendar.ts (Google Calendar). Fixed fixtures, no network.
// A test can put its own events on globalThis.__events; otherwise there is one meeting.
const STANDUP = [{ id: "e1", title: "Standup", start: "2026-12-14T10:00:00+05:30", end: "", link: "" }];
export async function getEventsForToday() {
  return globalThis.__events ?? STANDUP;
}
export async function getUpcomingEvents() {
  return globalThis.__events ?? STANDUP;
}
export async function getPastEvents() {
  if (globalThis.__pastEvents === "fail") throw new Error("calendar is down");
  return globalThis.__pastEvents ?? [];
}
export async function addMeetLink(eventId) {
  (globalThis.__domainWrites ??= []).push({ name: "addMeetLink", args: { event_id: eventId } });
  return { id: eventId, title: "Team standup", start: "2026-12-14T10:00:00+05:30", end: "2026-12-14T10:30:00+05:30", link: "", meet_link: "https://meet.google.com/new-link-abc" };
}
export async function createCalendarEvent(input) {
  (globalThis.__domainWrites ??= []).push({ name: "createCalendarEvent", args: input });
  return {
    id: "e9",
    title: input.title,
    start: input.start_iso,
    end: input.end_iso,
    link: "",
    meet_link: input.add_meet_link ? "https://meet.google.com/abc-defg-hij" : "",
  };
}
