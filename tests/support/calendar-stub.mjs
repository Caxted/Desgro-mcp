// Stand-in for src/lib/calendar.ts (Google Calendar). Fixed fixtures, no network.
export async function getEventsForToday() {
  return [{ id: "e1", title: "Standup", start: "2026-12-14T10:00:00+05:30", end: "", link: "" }];
}
export async function getUpcomingEvents() {
  return [{ id: "e1", title: "Standup", start: "2026-12-14T10:00:00+05:30", end: "", link: "" }];
}
export async function getPastEvents() {
  if (globalThis.__pastEvents === "fail") throw new Error("calendar is down");
  return globalThis.__pastEvents ?? [];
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
