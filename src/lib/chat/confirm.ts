import { refPrint } from "@/lib/chat/attach";
import { claimCall, doneMessage, readCallToken } from "@/lib/chat/pending";
import type { Toolbox } from "@/lib/chat/toolbox";
import { whenText } from "@/lib/edits/times";
import type { MeetShare } from "@/lib/whatsapp";

export type Confirmed =
  | { ok: true; message: string; /** The Google Meet that was made, to show and pass on. */ share?: MeetShare }
  | { ok: false; status: number; message: string };

/** The Meet link in what a calendar tool returned, if there is one. */
function meetFrom(output: string): MeetShare | undefined {
  try {
    const event = JSON.parse(output) as { meet_link?: unknown; title?: unknown; start?: unknown; end?: unknown };
    if (typeof event.meet_link !== "string" || !event.meet_link.startsWith("https://")) return undefined;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return { url: event.meet_link, title: text(event.title), when: whenText(text(event.start), text(event.end)) };
  } catch {
    return undefined;
  }
}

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
  const message = doneMessage(call.tool, call.args);
  const adding = call.tool === "add_meet_link";
  if (!adding && call.tool !== "create_calendar_event") return { ok: true, message };
  const share = meetFrom(out.text);
  if (share) return { ok: true, message, share };
  if (!adding && call.args.add_meet_link !== true) return { ok: true, message };
  // Saved, but without the link that was asked for: say so now, not at meeting time.
  const saved = adding ? "Saved." : `${message}.`;
  return { ok: true, message: `${saved} Google hasn't given a Meet link yet. Look at the event in your calendar, or ask Nila to add one.` };
}
