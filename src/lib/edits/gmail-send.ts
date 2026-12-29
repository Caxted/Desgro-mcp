/**
 * Sending an email. This is the ONLY file in the app that sends mail (a test fails if another one ever does), and
 * it is reached one way: the owner sees the whole email on a card in the in-app chat and presses Confirm, or says
 * "send it" while that card is the last thing on screen. The assistant can only prepare the card. The tool behind it
 * is registered for the in-app chat alone, so other AI apps connected over MCP have no way to send.
 */
import { gmailClient } from "@/lib/google";
import { refName, refPrint } from "@/lib/chat/attach";
import { ProposalError } from "@/lib/edits/errors";
import { composeEmail, emailWarnings, type EmailDraftInput } from "@/lib/edits/gmail-drafts";
import { guarded } from "@/lib/edits/guard";
import { buildMessage, toRaw } from "@/lib/edits/mime";

export type SendArgs = { to: string[]; cc?: string[]; subject: string; body: string; reply_to_message_id?: string; attach_pdfs?: string[] };

/** Fills in who a reply goes to and its subject, so the card shows (and signs) exactly what will be sent. */
export async function prepareSend(input: EmailDraftInput): Promise<{ args: SendArgs; warnings: string[] }> {
  const mail = await composeEmail(input);
  return {
    args: {
      to: mail.to,
      ...(mail.cc.length ? { cc: mail.cc } : {}),
      subject: mail.subject,
      body: mail.body,
      ...(mail.reply ? { reply_to_message_id: mail.reply.messageId } : {}),
    },
    warnings: emailWarnings(mail),
  };
}

export async function sendEmail(args: SendArgs, files: ReadonlyMap<string, Buffer> = new Map()): Promise<void> {
  // Nothing may be filled in at this point: it has to be word for word what was on the card.
  if (!args.to?.length || !args.subject) throw new ProposalError("The email has no recipient or subject.");
  const pdfs = (args.attach_pdfs ?? []).map((ref) => {
    const data = files.get(refPrint(ref));
    if (!data) throw new ProposalError("The attached PDF didn't come with the email, so it wasn't sent.");
    return { name: refName(ref), data };
  });
  const mail = await composeEmail(args);
  const raw = toRaw(
    buildMessage({
      to: mail.to,
      cc: mail.cc,
      subject: mail.subject,
      body: mail.body,
      pdfs,
      inReplyTo: mail.reply?.inReplyTo || undefined,
      references: mail.reply?.references || undefined,
    })
  );
  await guarded("Gmail", () =>
    gmailClient().users.messages.send({
      userId: "me",
      requestBody: { raw, ...(mail.reply?.threadId ? { threadId: mail.reply.threadId } : {}) },
    })
  );
}
