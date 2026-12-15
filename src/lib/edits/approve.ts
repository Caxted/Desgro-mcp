/**
 * The two things the /approve page does with a link:
 *   describeProposal  look at the live data and say what approving would do (writes nothing)
 *   approveProposal   do it, once, if the data still matches what was proposed
 *
 * Plain functions with the secret and the clock passed in, so they are easy to test and the page and
 * the Server Action stay thin. The caller must already have checked that the owner is signed in.
 */
import { GoogleConnectionError } from "@/lib/google-errors";
import { problemFrom, type Problem, type ProblemArea } from "@/lib/problems";
import { areaOf, prepare } from "@/lib/edits/index";
import { ProposalError, StaleError } from "@/lib/edits/errors";
import type { Outcome } from "@/lib/edits/types";
import { claimProposal, isProposalClaimed, readProposalToken, releaseProposal, type Preview } from "@/lib/proposals";

const INVALID: Problem = {
  kind: "other",
  tone: "warn",
  title: "This link isn't valid any more",
  body: "Approval links last 30 minutes and work once. Ask the assistant to prepare the change again.",
};

const USED: Problem = {
  kind: "other",
  tone: "info",
  title: "This change was already handled",
  body: "This link has been used. If you still want it, ask the assistant to prepare it again.",
};

/** The shared store couldn't say whether this link was used. Nothing is applied unless that is known. */
const CANT_CHECK: Problem = {
  kind: "other",
  tone: "warn",
  title: "Couldn't check this link just now",
  body: "Nothing was changed. Try again in a minute.",
};

type Options = { secret: string | null; now?: number };

/** Our own plain "no" first, then Google's, each in words someone can act on. */
function failureFrom(e: unknown, area: ProblemArea): Problem {
  if (e instanceof StaleError) {
    return { kind: "other", tone: "warn", title: "This changed in the meantime", body: e.message };
  }
  if (e instanceof ProposalError) {
    return { kind: "other", tone: "warn", title: "This can't be applied", body: e.ownerMessage ?? e.message };
  }
  return problemFrom(e, area);
}

/** True when Google clearly turned the request down, so nothing was written. */
function refused(e: unknown): boolean {
  if (!(e instanceof GoogleConnectionError)) return false;
  return e.code !== "other" || (e.status !== undefined && e.status >= 400 && e.status < 500);
}

export type Described =
  | { ok: true; preview: Preview; stale: string | null; expiresAt: number; minutesLeft: number }
  | { ok: false; problem: Problem };

export async function describeProposal(token: string | null | undefined, opts: Options): Promise<Described> {
  const now = opts.now ?? Date.now();
  const data = readProposalToken(token, opts.secret, now);
  if (!data) return { ok: false, problem: INVALID };
  try {
    if (await isProposalClaimed(data.jti)) return { ok: false, problem: USED };
  } catch {
    return { ok: false, problem: CANT_CHECK };
  }
  try {
    const prepared = await prepare(data);
    const expiresAt = data.exp * 1000;
    return {
      ok: true,
      preview: prepared.preview,
      stale: prepared.stale,
      expiresAt,
      minutesLeft: Math.max(1, Math.ceil((expiresAt - now) / 60000)),
    };
  } catch (e) {
    return { ok: false, problem: failureFrom(e, areaOf(data.kind)) };
  }
}

export type Approval =
  | { ok: true; outcome: Outcome }
  /** `retry`: nothing was written and the same link can be tried again (for example after reconnecting Google). */
  | { ok: false; problem: Problem; retry: boolean };

export async function approveProposal(token: string | null | undefined, opts: Options): Promise<Approval> {
  const now = opts.now ?? Date.now();
  const data = readProposalToken(token, opts.secret, now);
  if (!data) return { ok: false, problem: INVALID, retry: false };
  // One use per link. Taken BEFORE anything is read or written, so a double click can't apply it twice.
  try {
    if (!(await claimProposal(data.jti, data.exp * 1000, now))) return { ok: false, problem: USED, retry: false };
  } catch {
    return { ok: false, problem: CANT_CHECK, retry: true };
  }

  const area = areaOf(data.kind);
  let writing = false;
  try {
    const prepared = await prepare(data);
    if (prepared.stale) throw new StaleError(prepared.stale);
    writing = true;
    return { ok: true, outcome: await prepared.write() };
  } catch (e) {
    const ours = e instanceof StaleError || e instanceof ProposalError;
    const nothingWritten = !writing || ours || refused(e);
    if (nothingWritten) await releaseProposal(data.jti);

    const problem = failureFrom(e, area);
    if (!nothingWritten) {
      // Google didn't confirm either way (a timeout, say). Don't invite a blind retry.
      problem.body += " It may or may not have gone through, so check before asking again.";
    }
    return { ok: false, problem, retry: nothingWritten && !ours && !(e instanceof GoogleConnectionError && e.code === "other") };
  }
}
