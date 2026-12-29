import { refPrint } from "@/lib/chat/attach";
import { claimCall, doneMessage, readCallToken } from "@/lib/chat/pending";
import type { Toolbox } from "@/lib/chat/toolbox";

export type Confirmed =
  | { ok: true; message: string }
  | { ok: false; status: number; message: string };

const EXPIRED: Confirmed = {
  ok: false,
  status: 400,
  message: "This confirmation has expired or isn't valid any more. Ask Nila again.",
};

/** Plain messages we already wrote ourselves can be passed on. Anything else (Google's own wording) can't. */
const SAFE_TO_SHOW = /tracker sheet isn't set up|Google is not connected/i;

/**
 * The owner pressed Confirm on a card. Checks that the card is genuine, unexpired and unused, then runs
 * exactly the tool and details that were signed into it. The caller must already have checked who is signed in.
 */
export async function confirmCall(
  token: unknown,
  opts: { secret: string | null; toolbox: Toolbox; attached?: ReadonlyMap<string, Buffer>; now?: number }
): Promise<Confirmed> {
  const call = readCallToken(token, opts.secret, opts.now);
  if (!call) return EXPIRED;
  // Only real changes get here. A read-only tool never needs a confirmation, so a token naming one is not ours.
  if (!opts.toolbox.has(call.tool) || opts.toolbox.isReadOnly(call.tool)) return EXPIRED;

  // Checked before the press is used up: every PDF on the card has to be here, and be exactly that file.
  const wanted = Array.isArray(call.args.attach_pdfs) ? call.args.attach_pdfs.map(String) : [];
  if (wanted.some((ref) => !opts.attached?.has(refPrint(ref)))) {
    return { ok: false, status: 400, message: "The PDF is no longer in this browser, so the email wasn't sent. Ask Nila to make it again." };
  }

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
    const where = call.tool === "send_email" ? "in Sent in your Gmail before asking again, in case it went" : "in your tracker or calendar before asking again, in case part of it saved";
    return {
      ok: false,
      status: 502,
      message: `That didn't go through.${reason} Have a look ${where}.`,
    };
  }
  return { ok: true, message: doneMessage(call.tool, call.args) };
}
