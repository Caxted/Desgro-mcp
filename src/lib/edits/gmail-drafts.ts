/**
 * Email DRAFTS. This file can save a draft in Gmail for the owner to read, edit and send themselves.
 * It cannot send mail: that lives in gmail-send.ts alone, and a test fails if that ever changes.
 *
 * Saving a draft needs the optional "Gmail drafts and sending" permission (see src/lib/scopes.ts). Google has no
 * drafts-only permission, which is why it is opt-in and checked before a link is even made.
 */
import { forgetGoogleConnection, getConnectionStatus, gmailClient, type ConnectionStatus } from "@/lib/google";
import { toConnectionError } from "@/lib/google-errors";
import { headerMap, parseAddress } from "@/lib/gmail-parse";
import { count } from "@/lib/format";
import { NeedsEmailPermission, ProposalError, clip } from "@/lib/edits/errors";
import { guarded, httpStatus } from "@/lib/edits/guard";
import {
  MAX_BODY_CHARS,
  MAX_RECIPIENTS,
  MAX_SUBJECT_CHARS,
  assertAddress,
  assertOneLine,
  buildMessage,
  toRaw,
} from "@/lib/edits/mime";
import type { Handler, Outcome, Proposed } from "@/lib/edits/types";
import { asPayload, type EmailDraftPayload, type NewProposal, type Preview, type PreviewField } from "@/lib/proposals";

const SERVICE = "Gmail";
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RFC_MESSAGE_ID = /^<[^<>\s]{1,500}>$/;

export type EmailDraftInput = {
  to?: string[];
  cc?: string[];
  subject?: string;
  body: string;
  reply_to_message_id?: string;
  note?: string;
};

type ReplyContext = NonNullable<EmailDraftPayload["reply"]>;

/** The permission check comes first, so nobody is handed an approval link that can't work. */
async function requireDraftsPermission(): Promise<void> {
  const allowed = (s: ConnectionStatus) => s.state === "connected" && !!s.groups.find((g) => g.id === "gmail_drafts")?.granted;
  let status = await getConnectionStatus();
  if (!allowed(status)) {
    // The answer may be a minute old, and the owner may have pressed Allow since: ask Google again before saying no.
    forgetGoogleConnection();
    status = await getConnectionStatus();
  }
  if (status.state !== "connected") throw new ProposalError(status.message);
  if (!allowed(status)) {
    throw new NeedsEmailPermission(
      "Writing emails isn't allowed yet. Ask the owner to open Setup and press Allow next to \"Gmail drafts and sending\", then try again."
    );
  }
}

/** Looks up the email being answered, so the draft lands in the same conversation. */
async function loadReplyContext(messageId: string): Promise<ReplyContext> {
  if (!MESSAGE_ID.test(messageId)) throw new ProposalError("That isn't an email id. Get one from list_inbox or search_emails.");
  let data;
  try {
    ({ data } = await gmailClient().users.messages.get({
      userId: "me",
      id: messageId,
      format: "metadata",
      metadataHeaders: ["From", "Reply-To", "Subject", "Message-ID", "References"],
    }));
  } catch (e) {
    if (httpStatus(e) === 404) throw new ProposalError("There is no email with that id (it may have been deleted).");
    throw toConnectionError(e, SERVICE);
  }
  const h = headerMap(data.payload?.headers);
  const rfcId = (h["message-id"] ?? "").trim();
  const inReplyTo = RFC_MESSAGE_ID.test(rfcId) ? rfcId : "";
  // References = everything already in the chain, then the message being answered. Keep it short.
  let references = [h["references"] ?? "", inReplyTo].join(" ").replace(/\s+/g, " ").trim();
  while (references.length > 2000 && references.includes(" ")) references = references.slice(references.indexOf(" ") + 1);
  return {
    threadId: data.threadId ?? "",
    messageId,
    inReplyTo,
    references: /[\r\n]/.test(references) ? "" : references,
    from: h["reply-to"] || h["from"] || "",
    subject: h["subject"] || "",
  };
}

const stripReplyPrefix = (s: string) => s.replace(/^\s*((re|aw|sv)\s*:\s*)+/i, "").trim();

type Composed = Pick<EmailDraftPayload, "to" | "cc" | "subject" | "body" | "reply">;

/** Checks an email and fills in what a reply leaves out. Used for drafts and for sending. Writes nothing. */
export async function composeEmail(input: EmailDraftInput): Promise<Composed> {
  await guarded(SERVICE, requireDraftsPermission);

  const body = (input.body ?? "").replace(/\s+$/, "");
  if (!body.trim()) throw new ProposalError("The message is empty.");
  if (body.length > MAX_BODY_CHARS) throw new ProposalError(`The message is too long (${MAX_BODY_CHARS} characters at most).`);

  const reply = input.reply_to_message_id ? await guarded(SERVICE, () => loadReplyContext(input.reply_to_message_id!)) : undefined;

  let to = (input.to ?? []).map(assertAddress);
  if (to.length === 0 && reply) {
    const who = parseAddress(reply.from).email;
    if (!who) throw new ProposalError("Couldn't tell who to reply to. Pass the recipient in `to`.");
    to = [assertAddress(who)];
  }
  if (to.length === 0) throw new ProposalError("Who is it for? Pass at least one address in `to`.");
  const cc = (input.cc ?? []).map(assertAddress);
  if (to.length + cc.length > MAX_RECIPIENTS) throw new ProposalError(`At most ${MAX_RECIPIENTS} recipients per email.`);

  const subject = assertOneLine(
    "The subject",
    (input.subject ?? (reply ? `Re: ${stripReplyPrefix(reply.subject) || "(no subject)"}` : "")).trim(),
    MAX_SUBJECT_CHARS
  );
  if (!subject) throw new ProposalError("The email needs a subject.");

  return { to, cc, subject, body, ...(reply ? { reply } : {}) };
}

export function emailWarnings(p: Composed): string[] {
  const original = p.reply ? parseAddress(p.reply.from).email.toLowerCase() : "";
  const included = [...p.to, ...p.cc].some((a) => a.toLowerCase() === original);
  return original && !included ? ["This isn't addressed to the person who wrote to you."] : [];
}

export async function proposeEmailDraft(input: EmailDraftInput): Promise<Proposed> {
  const proposal: NewProposal = {
    kind: "email_draft",
    ...(await composeEmail(input)),
    ...(input.note ? { note: clip(input.note, 300) } : {}),
  };
  return { proposal, preview: emailDraft.preview(asPayload<EmailDraftPayload>(proposal), null) };
}

const who = (list: string[]) => list.join(", ");

export const emailDraft: Handler<EmailDraftPayload, null> = {
  staleMessage: "",
  read: async () => null, // a new draft touches nothing that exists, so there is nothing to compare against
  baseline: () => "",

  preview(p): Preview {
    const fields: PreviewField[] = [{ label: "To", after: who(p.to) }];
    if (p.cc.length) fields.push({ label: "Cc", after: who(p.cc) });
    fields.push({ label: "Subject", after: p.subject });
    if (p.reply) {
      const from = parseAddress(p.reply.from);
      fields.push({ label: "In reply to", after: `${from.name || from.email || "an earlier email"}: "${clip(p.reply.subject, 80)}"` });
    }
    return {
      area: "drafts",
      action: "draft",
      title: "Save an email draft",
      subject: p.subject,
      summary: `Save a draft to ${p.to.length > 1 ? count(p.to.length, "person", "people") : p.to[0]} with the subject "${clip(p.subject, 80)}".`,
      confirmLabel: "Save draft",
      destructive: false,
      fields,
      blocks: [{ label: "Message", text: p.body }],
      warnings: emailWarnings(p),
      note: p.note,
    };
  },

  async write(p): Promise<Outcome> {
    const raw = toRaw(
      buildMessage({
        to: p.to,
        cc: p.cc,
        subject: p.subject,
        body: p.body,
        inReplyTo: p.reply?.inReplyTo || undefined,
        references: p.reply?.references || undefined,
      })
    );
    await guarded(SERVICE, () =>
      gmailClient().users.drafts.create({
        userId: "me",
        requestBody: { message: { raw, ...(p.reply?.threadId ? { threadId: p.reply.threadId } : {}) } },
      })
    );
    return {
      title: "Draft saved",
      message: `A draft to ${who(p.to)} is waiting in your Gmail drafts. Nothing was sent. Open it there to read, edit and send it yourself.`,
      link: { label: "Open Gmail drafts", href: "https://mail.google.com/mail/u/0/#drafts" },
    };
  },
};
