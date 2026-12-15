/**
 * Builds the text of an email (RFC 5322 / MIME) for a Gmail DRAFT. Pure functions, no Google calls,
 * so the rules that keep it safe are easy to test:
 *  - a header can never contain a line break (which would let text smuggle in extra headers like Bcc)
 *  - non-English characters in the subject are encoded the way mail software expects
 *  - the body travels as base64, so nothing in it can be mistaken for a header or a boundary
 */
import { ProposalError, clip } from "@/lib/edits/errors";

const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export const MAX_RECIPIENTS = 10;
export const MAX_SUBJECT_CHARS = 300;
export const MAX_BODY_CHARS = 8000;

/** A plain address like name@example.com. Display names ("Asha <asha@…>") are not accepted. */
export function assertAddress(value: string): string {
  const v = String(value ?? "").trim();
  if (v.length > 254 || !EMAIL.test(v)) {
    throw new ProposalError(`"${clip(v, 60)}" isn't a plain email address. Use just the address, like asha@example.com.`);
  }
  return v;
}

/** A header value must be one line. */
export function assertOneLine(name: string, value: string, max = MAX_SUBJECT_CHARS): string {
  if (/[\r\n\u0000]/.test(value)) throw new ProposalError(`${name} can't contain line breaks.`);
  if (value.length > max) throw new ProposalError(`${name} is too long (${max} characters at most).`);
  return value;
}

/** RFC 2047: text outside plain ASCII is sent as =?UTF-8?B?…?= words, each short enough to be a legal header line. */
export function encodeHeaderText(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words: string[] = [];
  let chunk = "";
  for (const ch of text) {
    if (Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

export type MimeInput = {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** The Message-ID of the email being answered, with its angle brackets. */
  inReplyTo?: string;
  references?: string;
};

/** The whole email as text, ready to be base64url-encoded for Gmail. There is deliberately no "From" and no "Bcc". */
export function buildMessage(input: MimeInput): string {
  const to = input.to.map(assertAddress);
  const cc = input.cc.map(assertAddress);
  if (to.length === 0) throw new ProposalError("A draft needs at least one recipient.");

  const headers = [
    `To: ${to.join(", ")}`,
    ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
    `Subject: ${encodeHeaderText(assertOneLine("The subject", input.subject))}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${assertOneLine("In-Reply-To", input.inReplyTo, 600)}`] : []),
    ...(input.references ? [`References: ${assertOneLine("References", input.references, 2100)}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(input.body.replace(/\r\n|\r|\n/g, "\r\n"), "utf8").toString("base64");
  const wrapped = body.match(/.{1,76}/g)?.join("\r\n") ?? "";
  return `${headers.join("\r\n")}\r\n\r\n${wrapped}\r\n`;
}

/** Gmail's API wants the message base64url-encoded. */
export function toRaw(message: string): string {
  return Buffer.from(message, "utf8").toString("base64url");
}
