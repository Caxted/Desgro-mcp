import type { NewProposal, Preview, ProposalPayload } from "@/lib/proposals";

/** What the owner is told once a change has really been made. */
export type Outcome = {
  title: string;
  message: string;
  link?: { label: string; href: string };
};

/**
 * Everything one kind of change knows how to do. The same four steps serve three moments:
 * proposing (to record a baseline), showing the review page, and applying after approval.
 */
export type Handler<P extends ProposalPayload, Live> = {
  /** Shown when the live data no longer matches what was proposed. */
  staleMessage: string;
  /** Looks at the real, current state of whatever the change touches. Never writes. */
  read(payload: P): Promise<Live>;
  /** A fingerprint of `live`. It is stored in the proposal, then compared again at approval. Empty when a kind has no such check. */
  baseline(live: Live): string;
  /** What the owner sees before approving. Built from the actual change, never from the assistant's own wording. */
  preview(payload: P, live: Live): Preview;
  /** Makes the change. Only ever called after the owner approved. */
  write(payload: P, live: Live): Promise<Outcome>;
};

/** A proposal that has been looked at against the live data and is ready to show or apply. */
export type Prepared = {
  baseline: string;
  /** Why the live data no longer matches the proposal, or null if it still does. */
  stale: string | null;
  preview: Preview;
  write: () => Promise<Outcome>;
};

/** What a propose step hands back: the change to sign into a link, and what the owner will see. Nothing has been written. */
export type Proposed = { proposal: NewProposal; preview: Preview };
