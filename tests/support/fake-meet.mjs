// A small in-memory Google Meet (REST API v2): conference records, the space each one belongs to,
// transcripts and their spoken lines (paged like the real thing), participants and Gemini notes.
// Every call is recorded so tests can prove what was (and was not) asked of Google.
import { googleError } from "./fake-gmail.mjs";

const notFound = () => googleError(404, { error: { message: "Not found", status: "NOT_FOUND" } }, "Not found");

export function makeFakeMeet({
  records = [],
  spaces = {},
  transcripts = {},
  entries = {},
  participants = {},
  smartNotes = {},
  /** (callName, args) => an Error to throw, or nothing. */
  fail = null,
} = {}) {
  const calls = [];
  const enter = (name, args) => {
    calls.push({ name, args: structuredClone(args ?? {}) });
    const err = fail?.(name, args);
    if (err) throw err;
  };

  return {
    calls,
    callsTo: (name) => calls.filter((c) => c.name === name),
    spaces: {
      async get(args) {
        enter("spaces.get", args);
        if (!spaces[args.name]) throw notFound();
        return { data: structuredClone(spaces[args.name]) };
      },
    },
    conferenceRecords: {
      async list(args) {
        enter("conferenceRecords.list", args);
        return { data: { conferenceRecords: structuredClone(records) } };
      },
      async get(args) {
        enter("conferenceRecords.get", args);
        const r = records.find((x) => x.name === args.name);
        if (!r) throw notFound();
        return { data: structuredClone(r) };
      },
      transcripts: {
        async list(args) {
          enter("transcripts.list", args);
          return { data: { transcripts: structuredClone(transcripts[args.parent] ?? []) } };
        },
        entries: {
          async list(args) {
            enter("entries.list", args);
            const all = entries[args.parent] ?? [];
            const from = Number(args.pageToken ?? 0);
            const size = args.pageSize ?? 100;
            const page = all.slice(from, from + size);
            return {
              data: {
                transcriptEntries: structuredClone(page),
                nextPageToken: from + size < all.length ? String(from + size) : undefined,
              },
            };
          },
        },
      },
      participants: {
        async get(args) {
          enter("participants.get", args);
          if (!participants[args.name]) throw notFound();
          return { data: structuredClone(participants[args.name]) };
        },
      },
      smartNotes: {
        async list(args) {
          enter("smartNotes.list", args);
          return { data: { smartNotes: structuredClone(smartNotes[args.parent] ?? []) } };
        },
      },
    },
  };
}

// ---------- ready-made fixtures ----------

export const REC = "conferenceRecords/rec1";
export const MEET_CODE = "abc-defg-hij";

export const RECORD = (over = {}) => ({
  name: REC,
  space: "spaces/s1",
  startTime: "2026-12-14T10:00:00Z",
  endTime: "2026-12-14T10:40:00Z",
  ...over,
});

export const SPACE = { name: "spaces/s1", meetingCode: MEET_CODE, meetingUri: `https://meet.google.com/${MEET_CODE}` };

export const PEOPLE = {
  [`${REC}/participants/p1`]: { name: `${REC}/participants/p1`, signedinUser: { user: "users/1", displayName: "Asha Menon" } },
  [`${REC}/participants/p2`]: { name: `${REC}/participants/p2`, signedinUser: { user: "users/2", displayName: "Me" } },
  [`${REC}/participants/p3`]: { name: `${REC}/participants/p3`, anonymousUser: { displayName: "Guest caller" } },
};

/** `at` is seconds after the meeting started. */
export const LINE = (who, at, text) => ({
  participant: `${REC}/participants/${who}`,
  text,
  startTime: new Date(Date.parse("2026-12-14T10:00:00Z") + at * 1000).toISOString(),
});

export const TRANSCRIPT = (over = {}) => ({
  name: `${REC}/transcripts/t1`,
  state: "FILE_GENERATED",
  docsDestination: { exportUri: "https://docs.google.com/document/d/transcript-doc/export" },
  ...over,
});

/** A meeting with a transcript, the way most tests want it. */
export function meetWithTranscript(extra = {}) {
  return makeFakeMeet({
    records: [RECORD()],
    spaces: { "spaces/s1": SPACE },
    transcripts: { [REC]: [TRANSCRIPT()] },
    participants: PEOPLE,
    entries: {
      [`${REC}/transcripts/t1`]: [
        LINE("p1", 5, "Thanks for joining."),
        LINE("p1", 10, "Let's start with the quote."),
        LINE("p2", 90, "I'll send the revised quote by Friday."),
        LINE("p3", 120, "Can you also share the reel timeline?"),
        LINE("p1", 300, "Great."),
      ],
    },
    ...extra,
  });
}
