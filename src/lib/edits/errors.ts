/**
 * Two kinds of "no" that are not Google's fault. Both mean NOTHING was written.
 * Their messages are read by the assistant (when proposing) and by the owner (when approving),
 * so they say what is wrong and what to do next, in plain words.
 */

/** The request can't be turned into a safe change (bad range, nothing would change, too large, ...). */
export class ProposalError extends Error {
  /** What the owner reads on the review page, for messages that talk to the assistant (tool names and so on). */
  readonly ownerMessage?: string;

  constructor(message: string, ownerMessage?: string) {
    super(message);
    this.name = "ProposalError";
    this.ownerMessage = ownerMessage;
  }
}

/** Google hasn't been asked to allow writing email yet. The chat answers this one with a button. */
export class NeedsEmailPermission extends ProposalError {}

/** What is being changed is no longer the way it was when the change was proposed. */
export class StaleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleError";
  }
}

/** Shortens text that came from a caller before it is echoed back in a message. */
export function clip(text: unknown, max = 80): string {
  const s = String(text ?? "").replace(/[\r\n\t]+/g, " ");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
