/**
 * PDFs on an email. They live in the owner's browser, so the Confirm card is signed over each file's fingerprint and
 * the browser hands the file itself over when they agree. A file that doesn't match what was on the card is refused.
 */
import { createHash } from "node:crypto";
import { ProposalError } from "@/lib/edits/errors";

export type Pdf = { name: string; sha256: string; size: number };

/** Together. Vercel takes 4.5 MB a request, and files grow by a third on the way. */
export const MAX_ATTACHED_BYTES = 2_500_000;
const MAX_FILES = 3;

export const fingerprint = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const safeName = (name: string) => name.replace(/[\u0000-\u001f\u007f\\/"<>|:*?\u202a-\u202e]+/g, " ").trim().slice(0, 120) || "Report.pdf";

/** The list the browser sent of the PDFs in this chat, oldest first. */
export function cleanPdfs(raw: unknown): Pdf[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-20).flatMap((f: { name?: unknown; sha256?: unknown; size?: unknown } | null) =>
    f && typeof f.name === "string" && typeof f.sha256 === "string" && /^[0-9a-f]{64}$/.test(f.sha256) && typeof f.size === "number" ? [{ name: safeName(f.name), sha256: f.sha256, size: f.size }] : []
  );
}

/** "<fingerprint> <name>": one string, so both are covered by the card's signature. */
export const attachRef = (p: Pdf) => `${p.sha256} ${p.name}`;
export const refName = (ref: string) => ref.slice(65);
export const refPrint = (ref: string) => ref.slice(0, 64);

/** Finds the PDFs the assistant named. When two share a name, the newest is meant. */
export function choosePdfs(names: string[], made: Pdf[]): Pdf[] {
  const plain = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\.pdf$/, "");
  const chosen = [...new Set(names)].map((name) => {
    const found = made.findLast((p) => plain(p.name) === plain(name));
    if (found) return found;
    throw new ProposalError(
      made.length ? `There is no PDF called "${name.slice(0, 80)}" in this chat. There is: ${made.map((p) => `"${p.name}"`).join(", ")}.` : "There is no PDF in this chat to attach. Make it with make_pdf first, then call send_email again."
    );
  });
  if (chosen.length > MAX_FILES) throw new ProposalError(`At most ${MAX_FILES} PDFs can go on one email.`);
  if (chosen.reduce((sum, p) => sum + p.size, 0) > MAX_ATTACHED_BYTES) throw new ProposalError("Those PDFs are too big to email from here (2.5 MB at most). Make a shorter one, or ask the owner to download it and send it from Gmail.");
  return chosen;
}

/** The files that came with a Confirm press, by fingerprint. */
export function readFiles(raw: unknown): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const base64 of Array.isArray(raw) ? raw.slice(0, MAX_FILES) : []) {
    if (typeof base64 !== "string" || base64.length > MAX_ATTACHED_BYTES * 1.4) continue;
    const data = Buffer.from(base64, "base64");
    if (data.subarray(0, 5).toString("latin1") === "%PDF-") files.set(fingerprint(data), data);
  }
  return files;
}
