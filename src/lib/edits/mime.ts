/**
 * Builds the text of an email (RFC 5322 / MIME), for a draft or for sending. Pure functions, no Google calls,
 * so the rules that keep it safe are easy to test:
 *  - a header can never contain a line break (which would let text smuggle in extra headers like Bcc)
 *  - non-English characters in the subject are encoded the way mail software expects
 *  - the body travels as base64, so nothing in it can be mistaken for a header or a boundary
 */
import { randomBytes } from "node:crypto";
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
  pdfs?: { name: string; data: Buffer }[];
};

/** Base64 in lines of 76, as mail requires. */
const wrapped64 = (data: Buffer) => data.toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
/** A file name in any language (RFC 2231), after a plain one for old mail programs. */
const nameParams = (key: string, name: string) =>
  `${key}="${name.replace(/[^A-Za-z0-9 ._-]+/g, "").replace(/^[ .]+/, "") || "report.pdf"}"; ${key}*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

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
  ];
  const words = ['Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrapped64(Buffer.from(input.body.replace(/\r\n|\r|\n/g, "\r\n"), "utf8"))];
  if (!input.pdfs?.length) return `${[...headers, ...words].join("\r\n")}\r\n`;

  const edge = `dg_${randomBytes(18).toString("hex")}`;
  const parts = [
    words,
    ...input.pdfs.map((p) => [`Content-Type: application/pdf; ${nameParams("name", p.name)}`, "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; ${nameParams("filename", p.name)}`, "", wrapped64(p.data)]),
  ];
  return `${[...headers, `Content-Type: multipart/mixed; boundary="${edge}"`, "", ...parts.flatMap((p) => [`--${edge}`, ...p]), `--${edge}--`].join("\r\n")}\r\n`;
}

/** Gmail's API wants the message base64url-encoded. */
export function toRaw(message: string): string {
  return Buffer.from(message, "utf8").toString("base64url");
}
