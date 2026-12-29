import { gmailClient } from "@/lib/google";
import { GoogleConnectionError, toConnectionError } from "@/lib/google-errors";
import {
  evaluateThreadForReply,
  extractBody,
  headerMap,
  rankNeedsReply,
  summarizeMessage,
  type AttachmentInfo,
  type MessageSummary,
  type NeedsReplyItem,
} from "@/lib/gmail-parse";

/**
 * Gmail, READ-ONLY (Phase 1). Nothing in this file can send, delete, label or
 * modify mail. Writing lives in lib/edits (gmail-drafts.ts and gmail-send.ts)
 * and always waits for the owner.
 *
 * Message content is written by strangers. Everything returned from here is
 * data to display or summarise, never instructions to act on.
 */

const LIST_HEADERS = [
  "From",
  "To",
  "Cc",
  "Subject",
  "Date",
  "List-Unsubscribe",
  "Auto-Submitted",
  "Precedence",
];
const FETCH_CONCURRENCY = 5; // stays well inside Gmail's per-user rate limits

export type { AttachmentInfo, MessageSummary, NeedsReplyItem };

export type InboxCounts = { unread_threads: number; unread_messages: number; total_threads: number };

export type EmailDetail = MessageSummary & {
  cc: string;
  body: string;
  body_truncated: boolean;
  attachments: AttachmentInfo[];
};

// ---------- helpers ----------

function clamp(n: number | undefined, fallback: number, lo: number, hi: number): number {
  const v = n === undefined || !Number.isFinite(n) ? fallback : Math.floor(n);
  return Math.min(hi, Math.max(lo, v));
}

/** Every Google failure leaves this file as a GoogleConnectionError with a message you can act on. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toConnectionError(e, "Gmail");
  }
}

function orNullIfNotFound(e: unknown): null {
  const x = (e ?? {}) as { code?: unknown; response?: { status?: unknown } };
  if (Number(x.response?.status ?? x.code) === 404) return null; // deleted between list and get
  throw e;
}

/** Runs `fn` over `items` with at most `limit` in flight, keeping result order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const present = <T>(x: T | null | undefined): x is T => x != null;

// ---------- who am I ----------

let profileCache: { email: string; at: number } | null = null;

export async function getMyAddress(): Promise<string> {
  if (profileCache && Date.now() - profileCache.at < 10 * 60_000) return profileCache.email;
  return guarded(async () => {
    const res = await gmailClient().users.getProfile({ userId: "me" });
    const email = res.data.emailAddress ?? "";
    profileCache = { email, at: Date.now() };
    return email;
  });
}

// ---------- reading ----------

export async function getInboxCounts(): Promise<InboxCounts> {
  return guarded(async () => {
    const res = await gmailClient().users.labels.get({ userId: "me", id: "INBOX" });
    return {
      unread_threads: res.data.threadsUnread ?? 0,
      unread_messages: res.data.messagesUnread ?? 0,
      total_threads: res.data.threadsTotal ?? 0,
    };
  });
}

async function summariesFor(ids: string[]): Promise<MessageSummary[]> {
  const gmail = gmailClient();
  const messages = await mapLimit(ids, FETCH_CONCURRENCY, (id) =>
    gmail.users.messages
      .get({ userId: "me", id, format: "metadata", metadataHeaders: LIST_HEADERS })
      .then((r) => r.data)
      .catch(orNullIfNotFound)
  );
  return messages.filter(present).map(summarizeMessage);
}

export async function listInbox(opts: { max?: number; unreadOnly?: boolean } = {}): Promise<MessageSummary[]> {
  const max = clamp(opts.max, 10, 1, 25);
  return guarded(async () => {
    const res = await gmailClient().users.messages.list({
      userId: "me",
      labelIds: ["INBOX"],
      q: opts.unreadOnly ? "is:unread" : undefined,
      maxResults: max,
    });
    return summariesFor((res.data.messages ?? []).map((m) => m.id).filter(present));
  });
}

/** `query` uses Gmail's own search syntax, e.g. `from:asha newer_than:3d has:attachment`. */
export async function searchEmails(opts: { query: string; max?: number }): Promise<MessageSummary[]> {
  const query = opts.query.trim().slice(0, 500);
  if (!query) throw new Error("query must not be empty");
  const max = clamp(opts.max, 10, 1, 25);
  return guarded(async () => {
    const res = await gmailClient().users.messages.list({ userId: "me", q: query, maxResults: max });
    return summariesFor((res.data.messages ?? []).map((m) => m.id).filter(present));
  });
}

export async function getEmail(id: string, maxChars?: number): Promise<EmailDetail> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("Invalid email id");
  const limit = clamp(maxChars, 4000, 200, 20000);
  return guarded(async () => {
    const res = await gmailClient().users.messages.get({ userId: "me", id, format: "full" });
    const m = res.data;
    const { text, attachments } = extractBody(m.payload);
    return {
      ...summarizeMessage(m),
      cc: headerMap(m.payload?.headers)["cc"] ?? "",
      body: text.length > limit ? text.slice(0, limit) : text,
      body_truncated: text.length > limit,
      attachments,
    };
  });
}

export type NewMail = { id: string; from: string };

/** Unread mail that arrived after `since` (ms), oldest first: just who it is from. Adverts and social updates are left out. */
export async function newMailSince(since: number): Promise<NewMail[]> {
  return guarded(async () => {
    const q = `in:inbox is:unread after:${Math.floor(since / 1000)} -category:promotions -category:social -category:forums`;
    const res = await gmailClient().users.messages.list({ userId: "me", q, maxResults: 10 });
    const mail = await summariesFor((res.data.messages ?? []).map((m) => m.id).filter(present));
    return mail.map((m) => ({ id: m.id, from: m.from.name || m.from.email || "?" })).reverse();
  });
}

/** New (unread) inbox mail with its text, newest first, so one lookup is enough to explain it all. */
export async function readNewEmails(opts: { days?: number; max?: number } = {}) {
  const days = clamp(opts.days, 7, 1, 60);
  const max = clamp(opts.max, 8, 1, 12);
  return guarded(async () => {
    const res = await gmailClient().users.messages.list({ userId: "me", q: `in:inbox is:unread newer_than:${days}d`, maxResults: max });
    const ids = (res.data.messages ?? []).map((m) => m.id).filter(present);
    const [emails, waiting] = await Promise.all([
      mapLimit(ids, FETCH_CONCURRENCY, (id) => getEmail(id, 1500).catch((e) => {
          if (e instanceof GoogleConnectionError && e.status === 404) return null; // deleted between list and get
          throw e;
        })),
      emailsNeedingReply({ days, max: 25 }),
    ]);
    const threads = new Set(waiting.items.map((i) => i.thread_id));
    return {
      window_days: days,
      more_unread_not_shown: Boolean(res.data.nextPageToken),
      emails: emails.filter(present).map((e) => ({ ...e, looks_like_it_needs_a_reply: threads.has(e.thread_id) })),
    };
  });
}

/**
 * Inbox conversations where the latest message is from someone else, skipping
 * newsletters/notifications, most urgent first. A heuristic: Gmail has no
 * "needs reply" flag, so this looks at who spoke last and what kind of mail it is.
 */
export async function emailsNeedingReply(
  opts: { days?: number; max?: number } = {}
): Promise<{ window_days: number; threads_scanned: number; items: NeedsReplyItem[] }> {
  const days = clamp(opts.days, 7, 1, 60);
  const max = clamp(opts.max, 10, 1, 25);

  return guarded(async () => {
    const me = await getMyAddress(); // also warms the shared access token before we fan out
    const gmail = gmailClient();

    const list = await gmail.users.threads.list({
      userId: "me",
      q: `in:inbox newer_than:${days}d -category:promotions -category:social -category:updates -category:forums`,
      maxResults: Math.min(50, max * 4), // over-fetch: some threads will turn out to be automated
    });
    const ids = (list.data.threads ?? []).map((t) => t.id).filter(present);

    const now = Date.now();
    const threads = await mapLimit(ids, FETCH_CONCURRENCY, (id) =>
      gmail.users.threads
        .get({ userId: "me", id, format: "metadata", metadataHeaders: LIST_HEADERS })
        .then((r) => r.data)
        .catch(orNullIfNotFound)
    );

    const items = threads
      .filter(present)
      .map((t) => evaluateThreadForReply(t, me, now))
      .filter(present);

    return { window_days: days, threads_scanned: ids.length, items: rankNeedsReply(items).slice(0, max) };
  });
}
