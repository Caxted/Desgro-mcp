import { claimCall, doneMessage, readCallToken } from "@/lib/chat/pending";
import type { Toolbox } from "@/lib/chat/toolbox";

export type Confirmed =
  | { ok: true; message: string }
  | { ok: false; status: number; message: string };

const EXPIRED: Confirmed = {
  ok: false,
  status: 400,
  message: "This confirmation has expired or isn't valid any more. Ask the assistant again.",
};

/** Plain messages we already wrote ourselves can be passed on. Anything else (Google's own wording) can't. */
const SAFE_TO_SHOW = /tracker sheet isn't set up|Google is not connected/i;

/**
 * The owner pressed Confirm on a card. Checks that the card is genuine, unexpired and unused, then runs
 * exactly the tool and details that were signed into it. The caller must already have checked who is signed in.
 */
export async function confirmCall(
  token: unknown,
  opts: { secret: string | null; toolbox: Toolbox; now?: number }
): Promise<Confirmed> {
  const call = readCallToken(token, opts.secret, opts.now);
  if (!call) return EXPIRED;
  // Only real changes get here. A read-only tool never needs a confirmation, so a token naming one is not ours.
  if (!opts.toolbox.has(call.tool) || opts.toolbox.isReadOnly(call.tool)) return EXPIRED;

  // One press, one run. If we can't tell whether it was already pressed, we don't run it.
  try {
    if (!(await claimCall(call, opts.now))) {
      return { ok: false, status: 409, message: "You've already confirmed this one." };
    }
  } catch {
    return { ok: false, status: 503, message: "Couldn't check this just now, so nothing was changed. Try again in a minute." };
  }

  const out = await opts.toolbox.call(call.tool, call.args);
  if (out.isError) {
    // The change may or may not have been saved (a timeout, say), so the link is NOT given back.
    const reason = SAFE_TO_SHOW.test(out.text) ? ` ${out.text}` : "";
    return {
      ok: false,
      status: 502,
      message: `That didn't go through.${reason} Have a look in your tracker or calendar before asking again, in case part of it saved.`,
    };
  }
  return { ok: true, message: doneMessage(call.tool, call.args) };
}
