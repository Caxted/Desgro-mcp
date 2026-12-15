// A small in-memory Google Calendar. It keeps a version tag (etag) per event that changes on every edit,
// honours the "If-Match" header like the real API (412 when the event moved on), and records every call
// so tests can prove that proposing never writes.
import { googleError } from "./fake-gmail.mjs";

export const EVENT = (over = {}) => ({
  id: "evt1",
  summary: "Team standup",
  description: "Daily sync",
  location: "Studio",
  status: "confirmed",
  start: { dateTime: "2026-12-14T10:00:00+05:30", timeZone: "Asia/Kolkata" },
  end: { dateTime: "2026-12-14T10:30:00+05:30", timeZone: "Asia/Kolkata" },
  htmlLink: "https://calendar.google.com/event?eid=evt1",
  attendees: [
    { email: "me@example.com", self: true, organizer: true, responseStatus: "accepted" },
    { email: "asha@client.example", responseStatus: "needsAction" },
  ],
  organizer: { email: "me@example.com", self: true },
  ...over,
});

export function makeFakeCalendar(events = [EVENT()]) {
  let version = 1;
  const store = new Map(events.map((e) => [e.id, { etag: `"v1"`, ...structuredClone(e) }]));
  const calls = [];
  const notFound = () => googleError(404, { error: { message: "Not Found" } }, "Not Found");

  const WRITES = ["events.patch", "events.delete", "events.insert", "events.update"];

  return {
    calls,
    store,
    callsTo: (name) => calls.filter((c) => c.name === name),
    get writes() {
      return calls.filter((c) => WRITES.includes(c.name));
    },
    /** Simulates someone else editing the event after it was proposed. */
    touch(id, changes = {}) {
      Object.assign(store.get(id), changes, { etag: `"v${++version}"` });
    },
    events: {
      async get(args) {
        calls.push({ name: "events.get", args });
        const e = store.get(args.eventId);
        if (!e) throw notFound();
        return { data: structuredClone(e) };
      },
      async patch(args, options) {
        calls.push({ name: "events.patch", args: structuredClone(args), options });
        const e = store.get(args.eventId);
        if (!e) throw notFound();
        const want = options?.headers?.["If-Match"];
        if (want && want !== e.etag) throw googleError(412, { error: { message: "Precondition Failed" } }, "Precondition Failed");
        Object.assign(e, args.requestBody, { etag: `"v${++version}"` });
        return { data: structuredClone(e) };
      },
      async delete(args, options) {
        calls.push({ name: "events.delete", args: structuredClone(args), options });
        const e = store.get(args.eventId);
        if (!e) throw notFound();
        const want = options?.headers?.["If-Match"];
        if (want && want !== e.etag) throw googleError(412, { error: { message: "Precondition Failed" } }, "Precondition Failed");
        store.delete(args.eventId);
        return { data: {} };
      },
    },
  };
}
