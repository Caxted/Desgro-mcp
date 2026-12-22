/**
 * Turns a failure into something a non-technical person can act on: a short title,
 * one sentence, and (usually) one button. No environment-variable names, no raw
 * Google error text on the main screens. The technical message is kept in `details`
 * so it can sit behind a "Details" toggle for whoever needs it.
 */
import { GoogleConnectionError } from "@/lib/google-errors";
import type { ConnectionStatus } from "@/lib/google";
import { TallyError } from "@/lib/tally/errors";

export type ProblemArea = "calendar" | "inbox" | "tracker" | "drafts" | "meet";

export type Problem = {
  kind: "not_connected" | "expired" | "permission" | "api_disabled" | "tracker" | "other";
  tone: "info" | "warn" | "bad";
  title: string;
  body: string;
  action?: { label: string; href: string; external?: boolean };
  details?: string;
};

const API_NAME: Record<ProblemArea, string> = {
  calendar: "Google Calendar",
  inbox: "Gmail",
  tracker: "Google Sheets",
  drafts: "Gmail",
  meet: "Google Meet",
};

// Only Google's own console hosts may become links, so text inside an error can never turn into one.
const CONSOLE_URL = /https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"')<>]+/;

export const DRAFTS_CONNECT_HREF = "/api/auth/google?mode=connect&extras=drafts";
export const MEET_CONNECT_HREF = "/api/auth/google?mode=connect&extras=meet";

/** The "Allow" link for an optional permission group (its `extra` name, e.g. "drafts" or "meet"). */
export const connectExtraHref = (extra: string) => `/api/auth/google?mode=connect&extras=${encodeURIComponent(extra)}`;

export const TRACKER_PROBLEM: Problem = {
  kind: "tracker",
  tone: "info",
  title: "Set up your tracker",
  body: "Keep clients, tasks and follow-ups in one Google Sheet. One click creates it for you.",
  action: { label: "Set up tracker", href: "/setup#tracker" },
};

const NOT_CONNECTED_PROBLEM: Problem = {
  kind: "not_connected",
  tone: "info",
  title: "Connect your Google account",
  body: "Link Google once and your day shows up here.",
  action: { label: "Connect Google", href: "/setup" },
};

const EXPIRED_PROBLEM: Problem = {
  kind: "expired",
  tone: "warn",
  title: "Google needs you to reconnect",
  body: "The saved connection ran out, which happens from time to time. Reconnecting takes about a minute.",
  action: { label: "Reconnect Google", href: "/setup" },
};

/** The same wording for the "is Google connected at all?" check that the dashboard and setup pages make. */
export function problemFromStatus(status: Exclude<ConnectionStatus, { state: "connected" }>): Problem {
  switch (status.state) {
    case "not_configured":
      return NOT_CONNECTED_PROBLEM;
    case "expired":
      return EXPIRED_PROBLEM;
    default:
      return {
        kind: "other",
        tone: "bad",
        title: "Couldn't check your Google connection",
        body: "Google didn't answer as expected. Try again in a minute.",
        details: status.message,
      };
  }
}

/** A Tally problem for a card. TallyError messages are already plain English, so they are the body. */
export function problemFromTally(error: unknown): Problem {
  const code = error instanceof TallyError ? error.code : null;
  if (code === "not_connected") {
    return {
      kind: "not_connected",
      tone: "info",
      title: "Connect Tally",
      body: "Connect your accounts and their figures show up here.",
      action: { label: "Open setup", href: "/setup#tally" },
    };
  }
  return {
    kind: "other",
    tone: "warn",
    title: "Couldn't read Tally",
    body: error instanceof TallyError ? error.message : "Tally didn't answer as expected. Try again in a minute.",
    action: { label: "Check the connection", href: "/setup#tally" },
    details: error instanceof Error && !(error instanceof TallyError) ? error.message.slice(0, 400) : undefined,
  };
}

export function problemFrom(error: unknown, area: ProblemArea): Problem {
  const message = error instanceof Error ? error.message : String(error);

  if (/tracker sheet isn't set up|GOOGLE_SHEET_ID is not set/i.test(message)) return TRACKER_PROBLEM;

  if (error instanceof GoogleConnectionError) {
    switch (error.code) {
      case "not_connected":
        return NOT_CONNECTED_PROBLEM;
      case "expired":
        return EXPIRED_PROBLEM;
      case "scope_missing":
        return {
          kind: "permission",
          tone: "warn",
          title: `Allow ${API_NAME[area]}`,
          body: "One more permission is needed for this part.",
          action:
            area === "drafts"
              ? { label: "Allow email drafts", href: DRAFTS_CONNECT_HREF }
              : area === "meet"
                ? { label: "Allow meeting notes", href: MEET_CONNECT_HREF }
                : { label: "Open setup", href: "/setup" },
        };
      case "api_disabled": {
        const url = message.match(CONSOLE_URL)?.[0];
        return {
          kind: "api_disabled",
          tone: "warn",
          title: `Turn on the ${API_NAME[area]} API`,
          body: "It's switched off in your Google project. Turn it on, wait a minute, then refresh this page.",
          action: {
            label: "Turn it on",
            href: url ?? "https://console.cloud.google.com/apis/library",
            external: true,
          },
          details: message,
        };
      }
    }
  }

  return {
    kind: "other",
    tone: "bad",
    title: "Couldn't load this",
    body: "Google didn't answer as expected. Try again in a minute.",
    details: message.slice(0, 400),
  };
}
