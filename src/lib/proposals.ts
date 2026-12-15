/**
 * "Propose, then approve": how edits stay under the owner's control.
 *
 * The assistant can only PROPOSE a change. A proposal is a signed, expiring link to the /approve page. It
 * carries the exact change, and nothing is written to Google until the signed-in owner presses the
 * approve button there. The MCP key cannot approve anything: approving needs the owner's sign-in session.
 *
 * Proposals are stateless (a signed token, so this works on serverless hosting with no database). The
 * token proves WE made it and holds the change itself; the page re-reads the live data and refuses if it
 * moved on since (see `baseline`).
 */
import { randomBytes } from "node:crypto";
import { signToken, verifyToken } from "@/lib/session";
import { getStore } from "@/lib/store";
import { ProposalError } from "@/lib/edits/errors";
import type { Cell } from "@/lib/edits/a1";

export const PROPOSAL_TTL_S = 30 * 60;
/**
 * Approval links travel in a URL, and when you are signed out that URL also rides through the sign-in
 * round trip inside a cookie (browsers drop cookies over about 4 KB). So the link is kept short enough for
 * `sanitizeNext` to let it through. A test keeps the two numbers in step. In practice this is an email of
 * roughly 3,500 characters, or a block of about 15 rows of short cells.
 */
export const MAX_TOKEN_CHARS = 2400;

type Common = {
  v: 1;
  /** A random id, so one link can be used only once. */
  jti: string;
  /** The assistant's own one-line reason. Shown to the owner as the assistant's words, never as fact. */
  note?: string;
};

export type CalendarUpdatePayload = Common & {
  kind: "calendar_update";
  eventId: string;
  /** The event's version (etag) when proposed. */
  baseline: string;
  changes: { title?: string; start?: string; end?: string; description?: string; location?: string };
  notify: boolean;
};

export type CalendarDeletePayload = Common & {
  kind: "calendar_delete";
  eventId: string;
  baseline: string;
  notify: boolean;
};

export type SheetUpdatePayload = Common & {
  kind: "sheet_update";
  spreadsheetId: string;
  /** Full address with tab, like Tasks!A2:C4. */
  range: string;
  values: Cell[][];
  /** false = store exactly what was given (text stays text). true = let Sheets calculate formulas. */
  formulas: boolean;
  /** A fingerprint of the cells as they were when proposed. */
  baseline: string;
};

export type SheetAppendPayload = Common & {
  kind: "sheet_append";
  spreadsheetId: string;
  tab: string;
  values: Cell[][];
  formulas: boolean;
};

export type SheetClearPayload = Common & {
  kind: "sheet_clear";
  spreadsheetId: string;
  range: string;
  baseline: string;
};

export type EmailDraftPayload = Common & {
  kind: "email_draft";
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** Set when this is a reply, so Gmail files the draft in the same conversation. */
  reply?: { threadId: string; messageId: string; inReplyTo: string; references: string; from: string; subject: string };
};

export type ProposalPayload =
  | CalendarUpdatePayload
  | CalendarDeletePayload
  | SheetUpdatePayload
  | SheetAppendPayload
  | SheetClearPayload
  | EmailDraftPayload;

export type ProposalKind = ProposalPayload["kind"];

export const PROPOSAL_KINDS: readonly ProposalKind[] = [
  "calendar_update",
  "calendar_delete",
  "sheet_update",
  "sheet_append",
  "sheet_clear",
  "email_draft",
];

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NewProposal = DistributiveOmit<ProposalPayload, "v" | "jti">;

export type StampedProposal = ProposalPayload & { iat: number; exp: number };

/**
 * A proposal that was just made but not turned into a link yet, dressed up as a full payload so the same
 * preview code can describe it. (The id is a placeholder: previews never use it.)
 */
export function asPayload<P extends ProposalPayload>(proposal: NewProposal): P {
  return { ...proposal, v: 1, jti: "preview" } as unknown as P;
}

export function createProposalToken(
  proposal: NewProposal,
  secret: string,
  nowMs: number = Date.now()
): string {
  const payload = { ...proposal, v: 1, jti: randomBytes(12).toString("base64url") };
  const token = signToken("proposal", payload, secret, PROPOSAL_TTL_S, nowMs);
  if (token.length > MAX_TOKEN_CHARS) {
    throw new ProposalError(
      "This change is too large to review in one go. Split it into smaller pieces: fewer cells at a time, or a shorter email (about 3,000 characters at most)."
    );
  }
  return token;
}

/** Returns the proposal if the link is genuine and not expired, otherwise null. */
export function readProposalToken(
  token: string | undefined | null,
  secret: string | null,
  nowMs: number = Date.now()
): StampedProposal | null {
  if (!secret) return null;
  const data = verifyToken<ProposalPayload>("proposal", token, secret, nowMs);
  if (!data || data.v !== 1 || typeof data.jti !== "string" || !PROPOSAL_KINDS.includes(data.kind)) return null;
  return data;
}

// ---------- one use per link ----------

// Kept in the shared store (src/lib/store.ts), so every server instance agrees which links were used.
// A note is kept only until the link would have expired anyway, then the store forgets it by itself.
// If the store can't be reached these throw, and the callers refuse the link: failing closed beats applying a change twice.
const claimKey = (jti: string) => `claim:${jti}`;
const CLAIM_SLACK_S = 60;

/** Marks a link as used. Returns false if it already was. */
export async function claimProposal(jti: string, expiresAtMs: number, nowMs: number = Date.now()): Promise<boolean> {
  const seconds = Math.ceil((expiresAtMs - nowMs) / 1000) + CLAIM_SLACK_S;
  return getStore().setIfAbsent(claimKey(jti), "1", seconds);
}

/** Whether a link has already been used (and not released since). */
export async function isProposalClaimed(jti: string): Promise<boolean> {
  return (await getStore().get(claimKey(jti))) !== null;
}

/** Lets a link be tried again after a failure where nothing was written. */
export async function releaseProposal(jti: string): Promise<void> {
  try {
    await getStore().del(claimKey(jti));
  } catch {
    // Can't un-use it right now, so it stays used. Asking for a fresh link is the safe way out.
  }
}

// ---------- what the owner sees before approving ----------

export type PreviewField = {
  label: string;
  /** Absent when the field is new. */
  before?: string;
  /** Absent when the field is being removed. */
  after?: string;
};

export type GridCell = {
  text: string;
  /** The old value, when this cell is being overwritten. */
  was?: string;
  status: "same" | "changed" | "added" | "removed";
};

export type Grid = {
  /** What the first column means, e.g. "Row". */
  corner: string;
  columns: string[];
  rows: { label: string; cells: GridCell[] }[];
  hiddenRows: number;
  hiddenColumns: number;
};

/** Which Google service this touches, used to word any error in plain language. */
export type PreviewArea = "calendar" | "tracker" | "drafts";

export type Preview = {
  area: PreviewArea;
  action: "update" | "delete" | "append" | "clear" | "draft";
  /** "Change a calendar event" */
  title: string;
  /** What is being changed, e.g. the event name or "Tasks in Daily Tracker". */
  subject: string;
  /** One plain sentence, written by code (never by the assistant). */
  summary: string;
  confirmLabel: string;
  /** True for anything that removes things. The button turns red. */
  destructive: boolean;
  fields: PreviewField[];
  blocks: { label: string; text: string }[];
  grid?: Grid;
  warnings: string[];
  /** The assistant's own words about why. Shown in quotes, as its note. */
  note?: string;
};
