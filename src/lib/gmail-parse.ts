/**
 * Pure helpers that turn raw Gmail API objects into the small, tidy shapes the
 * dashboard and MCP tools return. No network calls and no Next.js imports, so all
 * of this is unit-testable with hand-written fixtures.
 *
 * The *Like types are structural subsets of the googleapis types, so real API
 * responses can be passed straight in.
 */

export type GmailHeader = { name?: string | null; value?: string | null };

export type GmailPart = {
  mimeType?: string | null;
  filename?: string | null;
  headers?: GmailHeader[] | null;
  body?: { size?: number | null; data?: string | null; attachmentId?: string | null } | null;
  parts?: GmailPart[] | null;
};

export type GmailMessageLike = {
  id?: string | null;
  threadId?: string | null;
  labelIds?: string[] | null;
  snippet?: string | null;
  internalDate?: string | null;
  payload?: GmailPart | null;
};

export type GmailThreadLike = { id?: string | null; messages?: GmailMessageLike[] | null };

export type Address = { name: string; email: string };

export type MessageSummary = {
  id: string;
  thread_id: string;
  from: Address;
  to: string;
  subject: string;
  received_at: string;
  snippet: string;
  unread: boolean;
  starred: boolean;
  important: boolean;
  link: string;
};

export type NeedsReplyItem = {
  thread_id: string;
  message_id: string;
  from: Address;
  subject: string;
  snippet: string;
  received_at: string;
  waiting_days: number;
  unread: boolean;
  starred: boolean;
  important: boolean;
  addressed_to_me: boolean;
  has_question: boolean;
  link: string;
};

export type AttachmentInfo = { filename: string; mime_type: string; size: number };

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- headers & addresses ----------

/** Lower-cased header name -> value. The first occurrence wins. */
export function headerMap(headers: GmailHeader[] | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers ?? []) {
    const name = h.name?.toLowerCase();
    if (name && !(name in out)) out[name] = h.value ?? "";
  }
  return out;
}

/** Parses `"Name" <a@b.com>`, `Name <a@b.com>` or a bare `a@b.com`. */
export function parseAddress(raw: string): Address {
  const s = (raw ?? "").slice(0, 1000).trim(); // headers are sender-controlled; cap before regex work
  const angled = s.match(/^(.*?)<([^<>]+)>\s*$/);
  if (angled) {
    const name = angled[1].trim().replace(/^"(.*)"$/, "$1").trim();
    return { name, email: angled[2].trim() };
  }
  return { name: "", email: s.includes("@") ? s : "" };
}

export function gmailLink(threadOrMessageId: string): string {
  return `https://mail.google.com/mail/u/0/#inbox/${threadOrMessageId}`;
}

// ---------- text ----------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  hellip: "...",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent: string) => {
    if (ent[0] === "#") {
      const code =
        ent[1].toLowerCase() === "x" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? match;
  });
}

const INLINE_TAGS = new Set(["a", "b", "i", "u", "em", "strong", "span", "font", "small", "sub", "sup", "code"]);
const RAW_TEXT_TAGS = new Set(["style", "script", "head"]);
const BLOCK_END = /^\/(?:p|div|li|tr|h[1-6]|blockquote)$/;

/**
 * Email HTML is attacker-controlled, so this is a single linear pass rather than a
 * stack of regexes: the obvious `/<[^>]+>/g` takes quadratic time on input like
 * "<<<<<<..." and could freeze the server for a single malicious message.
 * Every branch below either consumes input or stops, so the work is O(n).
 */
export function htmlToText(html: string): string {
  const src = html.slice(0, 200_000);
  const lower = src.toLowerCase();
  const out: string[] = [];
  const noCloseTag = new Set<string>(); // raw-text elements that are never closed later in the document
  let i = 0;

  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      out.push(src.slice(i));
      break;
    }
    out.push(src.slice(i, lt));

    // A "<" that can't start a tag ("a < b", "<<<") is plain text.
    if (!/[a-z/!?]/i.test(src[lt + 1] ?? "")) {
      out.push("<");
      i = lt + 1;
      continue;
    }

    // <!-- comments --> (including Outlook's [if mso] blobs) are dropped whole.
    if (lower.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      i = end === -1 ? src.length : end + 3;
      continue;
    }

    const gt = src.indexOf(">", lt + 1);
    if (gt === -1) {
      out.push(src.slice(lt)); // no ">" anywhere after this point, so nothing later can be a tag either
      break;
    }

    const head = lower.slice(lt + 1, lt + 16);
    const name = head.match(/^\/?([a-z][a-z0-9]*)/)?.[1] ?? "";
    i = gt + 1;

    if (!head.startsWith("/") && RAW_TEXT_TAGS.has(name) && !noCloseTag.has(name)) {
      const close = lower.indexOf(`</${name}`, i);
      if (close === -1) {
        noCloseTag.add(name);
      } else {
        const closeEnd = lower.indexOf(">", close);
        i = closeEnd === -1 ? src.length : closeEnd + 1;
      }
      out.push(" ");
    } else if (name === "br") {
      out.push("\n");
    } else if (BLOCK_END.test(head.split(/[\s>]/)[0])) {
      out.push("\n");
    } else {
      out.push(INLINE_TAGS.has(name) ? "" : " ");
    }
  }

  return decodeEntities(out.join(""))
    .replace(/[ \t ]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function decodeBase64Url(data: string): string {
  return Buffer.from(data, "base64url").toString("utf8");
}

/**
 * Walks a MIME tree and returns readable text (plain-text part preferred, HTML
 * stripped as a fallback) plus a list of attachments, which are never downloaded.
 */
export function extractBody(payload: GmailPart | null | undefined): {
  text: string;
  attachments: AttachmentInfo[];
} {
  const plain: string[] = [];
  const html: string[] = [];
  const attachments: AttachmentInfo[] = [];

  const walk = (part: GmailPart) => {
    const mime = (part.mimeType ?? "").toLowerCase();
    if (part.filename && part.body?.attachmentId) {
      attachments.push({ filename: part.filename, mime_type: mime, size: part.body.size ?? 0 });
      return;
    }
    if (part.parts?.length) {
      part.parts.forEach(walk);
      return;
    }
    const data = part.body?.data;
    if (!data) return;
    if (mime === "text/plain") plain.push(decodeBase64Url(data));
    else if (mime === "text/html") html.push(decodeBase64Url(data));
  };
  if (payload) walk(payload);

  const text = plain.length ? plain.join("\n").trim() : htmlToText(html.join("\n"));
  return { text, attachments };
}

// ---------- message summaries ----------

function isoFromInternalDate(internalDate: string | null | undefined, dateHeader?: string): string {
  const ms = Number(internalDate);
  if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString();
  const parsed = dateHeader ? Date.parse(dateHeader) : NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

export function summarizeMessage(m: GmailMessageLike): MessageSummary {
  const h = headerMap(m.payload?.headers);
  const labels = new Set(m.labelIds ?? []);
  return {
    id: m.id ?? "",
    thread_id: m.threadId ?? "",
    from: parseAddress(h["from"] ?? ""),
    to: h["to"] ?? "",
    subject: h["subject"] || "(no subject)",
    received_at: isoFromInternalDate(m.internalDate, h["date"]),
    snippet: decodeEntities(m.snippet ?? ""),
    unread: labels.has("UNREAD"),
    starred: labels.has("STARRED"),
    important: labels.has("IMPORTANT"),
    link: gmailLink(m.threadId ?? m.id ?? ""),
  };
}

// ---------- "needs a reply" ----------

const SKIPPED_CATEGORIES = [
  "CATEGORY_PROMOTIONS",
  "CATEGORY_SOCIAL",
  "CATEGORY_UPDATES",
  "CATEGORY_FORUMS",
];

const AUTOMATED_SENDER =
  /(^|[._+-])(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|newsletter|alerts?)([._+-]|@)/i;

/** Newsletters, receipts, notifications and bulk mail: things nobody expects a reply to. */
export function looksAutomated(
  h: Record<string, string>,
  labels: Set<string>,
  fromEmail: string
): boolean {
  if (SKIPPED_CATEGORIES.some((l) => labels.has(l))) return true;
  if (h["list-unsubscribe"]) return true;
  const auto = (h["auto-submitted"] ?? "").trim().toLowerCase();
  if (auto && auto !== "no") return true;
  if (["bulk", "list", "junk"].includes((h["precedence"] ?? "").trim().toLowerCase())) return true;
  return AUTOMATED_SENDER.test(fromEmail);
}

/**
 * Decides whether a thread is waiting on *me*: the latest real message must come
 * from someone else, and must not look automated. Returns null otherwise.
 */
export function evaluateThreadForReply(
  thread: GmailThreadLike,
  myEmail: string,
  nowMs: number
): NeedsReplyItem | null {
  const real = (thread.messages ?? []).filter((m) => !(m.labelIds ?? []).includes("DRAFT"));
  const last = real[real.length - 1]; // the API returns a thread's messages oldest-first
  if (!last) return null;

  const labels = new Set(last.labelIds ?? []);
  if (labels.has("SENT") || labels.has("SPAM") || labels.has("TRASH")) return null;

  const h = headerMap(last.payload?.headers);
  const from = parseAddress(h["from"] ?? "");
  const me = myEmail.trim().toLowerCase();
  if (me && from.email.toLowerCase() === me) return null;
  if (looksAutomated(h, labels, from.email)) return null;

  const receivedAt = isoFromInternalDate(last.internalDate, h["date"]);
  const receivedMs = Date.parse(receivedAt);
  const snippet = decodeEntities(last.snippet ?? "");

  return {
    thread_id: thread.id ?? last.threadId ?? "",
    message_id: last.id ?? "",
    from,
    subject: h["subject"] || "(no subject)",
    snippet,
    received_at: receivedAt,
    waiting_days: Number.isFinite(receivedMs) ? Math.max(0, Math.floor((nowMs - receivedMs) / DAY_MS)) : 0,
    unread: labels.has("UNREAD"),
    starred: labels.has("STARRED"),
    important: labels.has("IMPORTANT"),
    addressed_to_me: !!me && (h["to"] ?? "").toLowerCase().includes(me),
    has_question: snippet.includes("?"),
    link: gmailLink(thread.id ?? last.threadId ?? ""),
  };
}

/** Most urgent first: sent directly to me / starred / important / unread, then longest-waiting. */
export function rankNeedsReply(items: NeedsReplyItem[]): NeedsReplyItem[] {
  const score = (i: NeedsReplyItem) =>
    (i.addressed_to_me ? 2 : 0) + (i.starred ? 3 : 0) + (i.important ? 2 : 0) + (i.unread ? 1 : 0);
  const time = (i: NeedsReplyItem) => Date.parse(i.received_at) || 0;
  return [...items].sort((a, b) => score(b) - score(a) || time(a) - time(b));
}
