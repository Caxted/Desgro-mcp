/**
 * What the dashboard shows, loaded once per page view. React's cache() means the greeting line, the
 * cards and the "summary" sentence can all ask for the same thing without calling Google twice.
 * Each loader never throws: it returns { ok: false, error } so one broken service can't hide the others.
 */
import { cache } from "react";
import { getEventsForToday } from "@/lib/calendar";
import { listFollowupsDue, listTasks } from "@/lib/domain";
import { emailsNeedingReply, getInboxCounts } from "@/lib/gmail";
import { listRecentMeetings } from "@/lib/meet";
import { getConnectionStatus, type ConnectionStatus } from "@/lib/google";
import { DEFAULT_WORDS } from "@/lib/tally/categories";
import { DEMO_STATUS, demoAccounts, demoBooks, demoEvents, demoFollowups, demoInbox, demoMeetings, demoTasks } from "@/lib/demo-data";
import { accountSnapshots, companyBooks } from "@/lib/tally/service";

export type Loaded<T> = { ok: true; data: T } | { ok: false; error: unknown };

async function settle<T>(work: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    return { ok: false, error };
  }
}

export { trackerConfigured } from "@/lib/settings";

export const loadStatus = cache(
  async (demo: boolean): Promise<ConnectionStatus> => (demo ? DEMO_STATUS : getConnectionStatus())
);

export const loadEvents = cache((demo: boolean) =>
  settle(async () => (demo ? demoEvents() : await getEventsForToday()))
);

export const loadInbox = cache((demo: boolean) =>
  settle(async () => {
    if (demo) return demoInbox();
    const [counts, reply] = await Promise.all([getInboxCounts(), emailsNeedingReply({ days: 7, max: 8 })]);
    return { counts, reply };
  })
);

export const loadFollowups = cache((demo: boolean) =>
  settle(async () => (demo ? demoFollowups() : await listFollowupsDue(1)))
);

/** Past Google Meet calls (last 7 days). Only asked for once the optional Meeting notes permission is granted. */
export const loadMeetings = cache((demo: boolean) =>
  settle(async () => (demo ? demoMeetings() : await listRecentMeetings({ days: 7, max: 5 })))
);

/** The accounts figures, one entry per Tally company (empty when Tally isn't connected). Given up on after 10 seconds so the page never waits long. */
export const loadAccounts = cache((demo: boolean) =>
  settle(async () => (demo ? demoAccounts() : await accountSnapshots({ timeoutMs: 10_000 })))
);

/** One company's whole books, for the Accounts page. */
export const loadCompany = cache((demo: boolean, company: string) =>
  settle(async () => (demo ? { books: demoBooks(company), words: DEFAULT_WORDS } : await companyBooks(company, { timeoutMs: 20_000 })))
);

export const loadTasks = cache((demo: boolean) =>
  settle(async () => (demo ? demoTasks() : await listTasks({ status: "todo" })))
);
