/**
 * Every Google permission this app can ask for, grouped by the feature it powers.
 *
 * Adding a feature later means adding or extending a group
 * here. The setup page then shows it as "not connected" until the owner re-runs
 * "Connect Google" once, and nothing else needs to change.
 *
 * Groups marked `optional` are NOT part of the normal "Connect Google" request.
 * They are asked for only when the owner explicitly chooses them (`?extras=drafts`),
 * because they are a bigger step up in trust than the rest.
 */

const G = "https://www.googleapis.com/auth";

export type ScopeGroupId = "sheets" | "sheet_list" | "calendar" | "gmail" | "gmail_drafts" | "meet";

export type ScopeGroup = {
  id: ScopeGroupId;
  label: string;
  usedFor: string;
  /** All of these are requested and required. */
  scopes: string[];
  /** Broader scopes that also satisfy this group (so a later upgrade doesn't show as "missing"). */
  alsoAccepted: string[];
  /** Only requested when the owner opts in. Never counts as "missing" on the dashboard. */
  optional?: boolean;
  /** The `?extras=` value that opts in to an optional group. */
  extra?: string;
};

export const SCOPE_GROUPS: ScopeGroup[] = [
  {
    id: "sheets",
    label: "Google Sheets",
    usedFor: "Read and edit your spreadsheets",
    scopes: [`${G}/spreadsheets`],
    alsoAccepted: [],
  },
  {
    // Finding a sheet by its name. Only names and dates of files: what is inside is read with the permission above.
    id: "sheet_list",
    label: "List of your Google Sheets",
    usedFor: "Find a sheet when you say its name. It sees file names and dates in Google Drive, and can't open or change other files",
    scopes: [`${G}/drive.metadata.readonly`],
    alsoAccepted: [`${G}/drive.readonly`, `${G}/drive`],
  },
  {
    id: "calendar",
    label: "Google Calendar",
    usedFor: "See your schedule and change events",
    scopes: [`${G}/calendar`],
    alsoAccepted: [],
  },
  {
    id: "gmail",
    label: "Gmail (read-only)",
    usedFor: "Read your inbox. It can't send or delete anything",
    scopes: [`${G}/gmail.readonly`],
    alsoAccepted: [`${G}/gmail.modify`, "https://mail.google.com/"],
  },
  {
    // Google has no "drafts only" permission: gmail.compose also allows sending. The app sends
    // only from the in-app chat, after the owner agrees to the email shown. Opt-in, and spelled out.
    id: "gmail_drafts",
    label: "Gmail drafts and sending",
    usedFor: "Let Nila write emails for you. One is sent only after you see it and say yes",
    scopes: [`${G}/gmail.compose`],
    alsoAccepted: [`${G}/gmail.modify`, "https://mail.google.com/"],
    optional: true,
    extra: "drafts",
  },
  {
    // Reading what happened in past meetings (who was there, the transcript). It cannot join, record or change a meeting.
    // Optional because transcripts only exist on paid Google Workspace plans, so many accounts have no use for it.
    id: "meet",
    label: "Meeting notes (Google Meet)",
    usedFor: "Let Nila read your recent meetings and their transcripts. It can't join, record or change a meeting",
    scopes: [`${G}/meetings.space.readonly`],
    alsoAccepted: [],
    optional: true,
    extra: "meet",
  },
];

/** Signing in only proves who you are. It never touches Sheets, Calendar or Gmail. */
export const LOGIN_SCOPES = ["openid", "email", "profile"];

/** The normal "Connect Google" request. `openid email` lets us confirm which account consented. */
export const CONNECT_SCOPES = ["openid", "email", ...SCOPE_GROUPS.filter((g) => !g.optional).flatMap((g) => g.scopes)];

/** Core scopes plus whichever optional groups the owner asked for (e.g. `["drafts"]`). */
export function connectScopes(extras: string[] = []): string[] {
  const chosen = SCOPE_GROUPS.filter((g) => g.optional && g.extra && extras.includes(g.extra));
  return [...CONNECT_SCOPES, ...chosen.flatMap((g) => g.scopes)];
}

export type GroupStatus = {
  id: ScopeGroupId;
  label: string;
  usedFor: string;
  granted: boolean;
  optional: boolean;
  extra?: string;
};

export function groupStatus(grantedScopes: string[]): GroupStatus[] {
  const have = new Set(grantedScopes);
  return SCOPE_GROUPS.map((g) => ({
    id: g.id,
    label: g.label,
    usedFor: g.usedFor,
    granted: g.scopes.every((s) => have.has(s)) || g.alsoAccepted.some((s) => have.has(s)),
    optional: Boolean(g.optional),
    extra: g.extra,
  }));
}

/** Core features that are switched off. Optional groups never count. */
export function missingCore(groups: GroupStatus[]): GroupStatus[] {
  return groups.filter((g) => !g.optional && !g.granted);
}
