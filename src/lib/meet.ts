import { getPastEvents } from "@/lib/calendar";
import { meetClient } from "@/lib/google";
import { GoogleConnectionError, toConnectionError } from "@/lib/google-errors";

/**
 * Google Meet, READ-ONLY: which meetings happened, and what was said in them.
 *
 * Nothing here can join, record, end or change a meeting. Transcripts exist only when someone turned on
 * transcription during the call, which Google limits to paid Workspace plans. When there is none we say so
 * in plain words instead of failing.
 *
 * Everything said in a meeting was said by people, so the text is data to report on, never instructions.
 */

const SERVICE = "Google Meet";
const CONCURRENCY = 5; // well inside Meet's per-user rate limits
const MAX_MEETINGS = 20;
const ENTRY_PAGE_SIZE = 100;
const MAX_ENTRY_PAGES = 40; // about 4,000 spoken lines: far more than an hour of talk
const MAX_LOOKUPS = 40; // distinct speakers we will look a name up for
/** Kept under the assistant's 24,000-character cap on any tool result, with room for the other fields. */
export const DEFAULT_TRANSCRIPT_CHARS = 16_000;

export const NO_TRANSCRIPT_REASON =
  "There is no transcript for this meeting. Google Meet only writes one when someone turns on transcription during the call, and that usually needs a paid Google Workspace plan (it isn't available on a free Gmail account).";

/** A meeting id is the last part of Google's `conferenceRecords/<id>`. Anything else is refused before it reaches Google. */
const MEETING_ID = /^[A-Za-z0-9_-]{4,120}$/;

export type MeetingSummary = {
  /** Pass this to getMeetingTranscript. */
  id: string;
  title: string;
  meeting_code: string;
  meet_link: string;
  start: string;
  /** Empty while the meeting is still going. */
  end: string;
  ongoing: boolean;
  minutes: number | null;
  /** null = we could not check. */
  has_transcript: boolean | null;
};

type PastEvent = { title: string; meet_link?: string };

// ---------- small helpers ----------

/** Turns Google's refusals into plain words. Permission and "API is off" cases come from the shared mapper. */
function meetError(e: unknown): GoogleConnectionError {
  const err = toConnectionError(e, SERVICE);
  if (err.code === "scope_missing") {
    // "Reconnect Google" asks only for the core permissions, so it would never add this one.
    return new GoogleConnectionError(
      "scope_missing",
      `Meeting notes aren't allowed yet. Open Setup and press "Allow" next to "Meeting notes (Google Meet)", then try again.`,
      err.status
    );
  }
  if (err.code !== "other") return err;
  if (err.status === 403) {
    return new GoogleConnectionError("other", "Google didn't let this account see that meeting.", 403);
  }
  if (err.status === 404) {
    return new GoogleConnectionError(
      "other",
      "Google has no record of that meeting. Meeting records are only kept for a limited time.",
      404
    );
  }
  return err;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

const idOf = (name: string | null | undefined) => (name ?? "").replace(/^conferenceRecords\//, "");

function minutesBetween(start?: string | null, end?: string | null): number | null {
  const a = start ? Date.parse(start) : NaN;
  const b = end ? Date.parse(end) : NaN;
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? Math.round((b - a) / 60000) : null;
}

/** "75:03" style offset from the start of the meeting. */
function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function titleFor(code: string, events: PastEvent[]): string {
  if (code) {
    const needle = code.toLowerCase();
    const hit = events.find((e) => e.meet_link && e.meet_link.toLowerCase().includes(needle));
    if (hit?.title) return hit.title;
  }
  return "Google Meet call";
}

/** Past calendar events are only used to put a name to a call, so a Calendar hiccup must never hide the meetings. */
async function pastEvents(days: number): Promise<PastEvent[]> {
  try {
    return await getPastEvents(days);
  } catch {
    return [];
  }
}

async function codeOf(spaceName: string | null | undefined): Promise<{ code: string; link: string }> {
  if (!spaceName) return { code: "", link: "" };
  try {
    const res = await meetClient().spaces.get({ name: spaceName });
    return { code: res.data.meetingCode ?? "", link: res.data.meetingUri ?? "" };
  } catch {
    return { code: "", link: "" };
  }
}

type RecordLite = { name?: string | null; space?: string | null; startTime?: string | null; endTime?: string | null };

async function summarise(record: RecordLite, events: PastEvent[]): Promise<MeetingSummary> {
  const { code, link } = await codeOf(record.space);
  let has: boolean | null = null;
  try {
    const t = await meetClient().conferenceRecords.transcripts.list({ parent: record.name ?? "", pageSize: 5 });
    has = (t.data.transcripts ?? []).length > 0;
  } catch {
    has = null;
  }
  return {
    id: idOf(record.name),
    title: titleFor(code, events),
    meeting_code: code,
    meet_link: link || (code ? `https://meet.google.com/${code}` : ""),
    start: record.startTime ?? "",
    end: record.endTime ?? "",
    ongoing: !record.endTime,
    minutes: minutesBetween(record.startTime, record.endTime),
    has_transcript: has,
  };
}

// ---------- recent meetings ----------

export async function listRecentMeetings(opts: { days?: number; max?: number } = {}): Promise<MeetingSummary[]> {
  const days = Math.min(Math.max(Math.floor(opts.days ?? 7), 1), 30);
  const max = Math.min(Math.max(Math.floor(opts.max ?? 10), 1), MAX_MEETINGS);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  let records: RecordLite[] = [];
  try {
    let pageToken: string | undefined;
    for (let page = 0; page < 3 && records.length < max; page++) {
      const res = await meetClient().conferenceRecords.list({
        filter: `start_time>="${since}"`,
        pageSize: Math.min(max, 25),
        pageToken,
      });
      records = records.concat(res.data.conferenceRecords ?? []);
      pageToken = res.data.nextPageToken ?? undefined;
      if (!pageToken) break;
    }
  } catch (e) {
    throw meetError(e);
  }

  records = records.slice(0, max);
  if (records.length === 0) return [];
  const events = await pastEvents(days + 1);
  return mapLimit(records, CONCURRENCY, (r) => summarise(r, events));
}

// ---------- one meeting's transcript ----------

export type MeetingTranscript = {
  meeting: MeetingSummary;
  /** Empty when the meeting has no transcript. */
  text: string;
  /** Why there is no text, in plain words. */
  reason?: string;
  truncated: boolean;
  /** When truncated, ask again from this minute to read the rest. */
  next_from_minute?: number;
  speakers: string[];
  /** A Google Doc with the transcript / Gemini notes, when Google made one. */
  transcript_doc?: string;
  notes_doc?: string;
};

type Entry = { participant?: string | null; text?: string | null; startTime?: string | null };

export async function getMeetingTranscript(
  id: string,
  opts: { from_minute?: number; max_chars?: number } = {}
): Promise<MeetingTranscript> {
  if (!MEETING_ID.test(id)) {
    throw new Error("That isn't a meeting id. Get one from the list of recent meetings first.");
  }
  const name = `conferenceRecords/${id}`;
  const fromMinute = Math.max(0, Math.floor(opts.from_minute ?? 0));
  const fromMs = fromMinute * 60_000;
  const maxChars = Math.min(Math.max(Math.floor(opts.max_chars ?? DEFAULT_TRANSCRIPT_CHARS), 2_000), DEFAULT_TRANSCRIPT_CHARS);

  const meet = meetClient();
  let record: RecordLite;
  let transcripts: { name?: string | null; state?: string | null; docsDestination?: { exportUri?: string | null } | null }[];
  try {
    record = (await meet.conferenceRecords.get({ name })).data;
    transcripts = (await meet.conferenceRecords.transcripts.list({ parent: name, pageSize: 10 })).data.transcripts ?? [];
  } catch (e) {
    throw meetError(e);
  }

  const ageDays = record.startTime ? Math.ceil((Date.now() - Date.parse(record.startTime)) / 86_400_000) + 1 : 30;
  const events = await pastEvents(Math.min(Math.max(ageDays, 2), 31));
  const summary = await summarise({ ...record, name }, events);

  const notesDoc = await smartNotesDoc(name);

  const pick =
    transcripts.find((t) => t.state === "FILE_GENERATED") ?? transcripts.find((t) => t.state === "ENDED") ?? transcripts[0];
  if (!pick?.name) {
    return {
      meeting: { ...summary, has_transcript: false },
      text: "",
      reason: NO_TRANSCRIPT_REASON,
      truncated: false,
      speakers: [],
      ...(notesDoc ? { notes_doc: notesDoc } : {}),
    };
  }

  // Walk the spoken lines in order, skipping everything before `from_minute`.
  const startMs = record.startTime ? Date.parse(record.startTime) : NaN;
  const names = new Map<string, string>();
  const speakersSeen: string[] = [];
  let lookups = 0;

  async function who(participant: string | null | undefined): Promise<string> {
    const key = participant ?? "";
    if (!key) return "Someone";
    const known = names.get(key);
    if (known) return known;
    let label = "Someone";
    if (lookups < MAX_LOOKUPS) {
      lookups++;
      try {
        const p = (await meet.conferenceRecords.participants.get({ name: key })).data;
        label = p.signedinUser?.displayName || p.anonymousUser?.displayName || p.phoneUser?.displayName || `Guest ${names.size + 1}`;
      } catch {
        label = `Guest ${names.size + 1}`;
      }
    }
    names.set(key, label);
    if (!speakersSeen.includes(label)) speakersSeen.push(label);
    return label;
  }

  const lines: string[] = [];
  let chars = 0;
  let truncated = false;
  let nextFromMs = 0;
  let lastSpeaker = "";
  let pageToken: string | undefined;

  try {
    outer: for (let page = 0; page < MAX_ENTRY_PAGES; page++) {
      const res = await meet.conferenceRecords.transcripts.entries.list({
        parent: pick.name,
        pageSize: ENTRY_PAGE_SIZE,
        pageToken,
      });
      const entries: Entry[] = res.data.transcriptEntries ?? [];
      for (const entry of entries) {
        const text = (entry.text ?? "").trim();
        if (!text) continue;
        const at = entry.startTime && Number.isFinite(startMs) ? Date.parse(entry.startTime) - startMs : NaN;
        if (Number.isFinite(at) && at < fromMs) continue;

        const speaker = await who(entry.participant);
        // Same person talking on: keep it in one paragraph instead of repeating the name and time.
        if (speaker === lastSpeaker && lines.length > 0) {
          if (chars + text.length + 1 > maxChars) {
            truncated = true;
            nextFromMs = Number.isFinite(at) ? at : fromMs;
            break outer;
          }
          lines[lines.length - 1] += ` ${text}`;
          chars += text.length + 1;
        } else {
          let line = `${Number.isFinite(at) ? `[${clock(at)}] ` : ""}${speaker}: ${text}`;
          // One enormous line must not stop the reading from ever moving forward.
          if (lines.length === 0 && line.length > maxChars) line = `${line.slice(0, maxChars - 2)}…`;
          if (chars + line.length + 1 > maxChars) {
            truncated = true;
            nextFromMs = Number.isFinite(at) ? at : fromMs;
            break outer;
          }
          lines.push(line);
          chars += line.length + 1;
          lastSpeaker = speaker;
        }
      }
      pageToken = res.data.nextPageToken ?? undefined;
      if (!pageToken) break;
    }
  } catch (e) {
    throw meetError(e);
  }

  return {
    meeting: { ...summary, has_transcript: true },
    text: lines.join("\n"),
    ...(lines.length === 0
      ? { reason: fromMs > 0 ? "Nothing was said after that point." : "The transcript is empty. Google may still be processing it, so try again in a few minutes." }
      : {}),
    truncated,
    // Always at least one minute further on, so asking again can never loop on the same spot.
    ...(truncated ? { next_from_minute: Math.max(Math.floor(nextFromMs / 60_000), fromMinute + 1) } : {}),
    speakers: speakersSeen,
    ...(pick.docsDestination?.exportUri ? { transcript_doc: pick.docsDestination.exportUri } : {}),
    ...(notesDoc ? { notes_doc: notesDoc } : {}),
  };
}

/** Google's own AI notes for the call, when it made some. Optional, so any failure just means "none". */
async function smartNotesDoc(recordName: string): Promise<string | undefined> {
  try {
    const res = await meetClient().conferenceRecords.smartNotes.list({ parent: recordName, pageSize: 5 });
    const note = (res.data.smartNotes ?? []).find((n) => n.docsDestination?.exportUri);
    return note?.docsDestination?.exportUri ?? undefined;
  } catch {
    return undefined;
  }
}
