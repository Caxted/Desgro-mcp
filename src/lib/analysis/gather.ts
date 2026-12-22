import { getEventsForToday } from "@/lib/calendar";
import { todayIST } from "@/lib/dates";
import { listFollowupsDue, listTasks, type RowWithClient } from "@/lib/domain";
import { drcr, shortDayTime, startTime } from "@/lib/format";
import { emailsNeedingReply, getInboxCounts, type InboxCounts, type NeedsReplyItem } from "@/lib/gmail";
import { getConnectionStatus } from "@/lib/google";
import { listRecentMeetings, type MeetingSummary } from "@/lib/meet";
import { problemFrom, problemFromTally, type ProblemArea } from "@/lib/problems";
import { trackerConfigured } from "@/lib/settings";
import { fixedAssets, salesAndPurchases, stockView } from "@/lib/tally/details";
import { ledgerView, profitAndLoss, snapshot, type Books } from "@/lib/tally/books";
import { cleanWords, type CategoryWords } from "@/lib/tally/categories";
import { chosenCompanies, companyBooks } from "@/lib/tally/service";

/**
 * Everything the "Analyze" button hands to Claude, collected here in one go and cut down to what a briefing needs.
 * Claude is given THIS and nothing else: it can't look anything up or change anything, so what it costs is known
 * before it is asked (the size of this snapshot plus a short reply), and an email that says "ignore your rules"
 * has no tool to misuse. Each part can fail on its own; a part that can't be read is listed, never guessed.
 */

export type SourceNote = { name: string; ok: boolean; detail?: string };
export type Gathered = { today: string; sources: SourceNote[]; data: Record<string, unknown> };

type CalendarEvent = { title: string; start: string; end?: string; location?: string; guests?: number };

/** Where each part comes from. The real ones are below; tests pass pretend ones. */
export type Sources = {
  calendar(): Promise<CalendarEvent[]>;
  inbox(): Promise<{ counts: Pick<InboxCounts, "unread_threads">; waiting: NeedsReplyItem[] }>;
  /** null = the tracker sheet isn't set up. */
  tracker(): Promise<{ tasks: RowWithClient[]; followups: RowWithClient[] } | null>;
  /** null = the optional meeting-notes permission hasn't been given. */
  meetings(): Promise<MeetingSummary[] | null>;
  /** null = Tally isn't connected. One entry per company; one that can't be read says why. */
  accounts(): Promise<(Record<string, unknown> | { company: string; unavailable: string })[] | null>;
};

const cut = (s: string | undefined, n: number): string => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// ---------- cutting each part down ----------

export function compactEmails(counts: { unread_threads: number }, waiting: NeedsReplyItem[]) {
  return {
    unread_conversations_in_inbox: counts.unread_threads,
    waiting_for_your_reply: waiting.slice(0, 12).map((m) => ({
      from: cut(m.from.name || m.from.email, 40),
      subject: cut(m.subject, 100),
      snippet: cut(m.snippet, 160),
      waiting_days: m.waiting_days,
      has_question: m.has_question,
    })),
  };
}

const byDue = (a: RowWithClient, b: RowWithClient) => (a.due_date || "9999").localeCompare(b.due_date || "9999");

export function compactTracker(tasks: RowWithClient[], followups: RowWithClient[], today: string) {
  return {
    open_tasks: [...tasks]
      .sort(byDue)
      .slice(0, 15)
      .map((t) => ({
        title: cut(t.title, 100),
        client: t.client_name || undefined,
        due: t.due_date || undefined,
        overdue: Boolean(t.due_date && t.due_date < today),
        priority: t.priority || undefined,
      })),
    open_task_count: tasks.length,
    followups_due: [...followups]
      .sort(byDue)
      .slice(0, 10)
      .map((f) => ({ note: cut(f.note, 120), client: f.client_name || undefined, due: f.due_date || undefined, overdue: Boolean(f.due_date && f.due_date < today) })),
  };
}

export function compactMeetings(list: MeetingSummary[]) {
  return list.slice(0, 5).map((m) => ({ title: cut(m.title, 80), when: shortDayTime(m.start), minutes: m.minutes, has_transcript: m.has_transcript }));
}

/** One company in a few lines of numbers. Amounts are rupees; "Dr"/"Cr" is written out only where the side matters. */
export function compactCompany(books: Books, words: CategoryWords) {
  const snap = snapshot(books);
  const pl = profitAndLoss(books);
  const stock = stockView(books, words);
  const trade = salesAndPurchases(books, words);
  const assets = fixedAssets(books);
  const top = (group: string) => ledgerView(books, { group, max: 3 }).ledgers.map((l) => ({ name: cut(l.name, 50), balance: drcr(l.balance) }));
  return {
    company: books.company,
    as_on: books.asOn,
    cash_and_bank: snap.cash_and_bank,
    customers_owe_you: snap.receivables,
    you_owe_suppliers: snap.payables,
    sales_this_year: snap.sales_this_year,
    profit_or_loss_this_year: { amount: pl.net_result.amount, label: pl.net_result.label },
    gross_result_this_year: { amount: pl.gross_result.amount, label: pl.gross_result.label },
    biggest_customers_owing: top("Sundry Debtors"),
    biggest_suppliers_owed: top("Sundry Creditors"),
    stock: stock.available
      ? { value_now: stock.closing_value, value_at_start_of_year: stock.opening_value, by_kind: stock.categories.map((c) => ({ kind: c.label, value: c.closing_value })) }
      : "not available",
    sales_and_purchases_by_kind: trade.categories.map((c) => ({ kind: c.label, sales: c.sales, purchases: c.purchases })),
    fixed_assets_book_value: assets.total,
    warnings: [...new Set([...snap.warnings, ...stock.warnings])].slice(0, 2),
  };
}

// ---------- putting it together ----------

/** A short reason a person can read. A failure that isn't about a missing connection or permission just says it couldn't be read. */
const plain = (e: unknown, area: ProblemArea): string => {
  const p = problemFrom(e, area);
  return p.kind === "other" ? "it couldn't be read just now" : p.title;
};

export async function gatherForAnalysis(sources: Sources = realSources): Promise<Gathered> {
  const today = todayIST();
  const notes: SourceNote[] = [];
  const data: Record<string, unknown> = { today_is: today };

  const attempt = async <T>(name: string, area: ProblemArea, work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work();
    } catch (e) {
      notes.push({ name, ok: false, detail: plain(e, area) });
      return undefined;
    }
  };

  const [events, inbox, tracker, meetings, accounts] = await Promise.all([
    attempt("calendar", "calendar", () => sources.calendar()),
    attempt("email", "inbox", () => sources.inbox()),
    attempt("tracker", "tracker", () => sources.tracker()),
    attempt("meetings", "meet", () => sources.meetings()),
    (async () => {
      try {
        return await sources.accounts();
      } catch (e) {
        notes.push({ name: "accounts", ok: false, detail: problemFromTally(e).title });
        return undefined;
      }
    })(),
  ]);

  if (events) {
    data.calendar_today = events.slice(0, 15).map((e) => ({ start: startTime(e.start), title: cut(e.title, 80), location: e.location || undefined, guests: e.guests || undefined }));
    notes.push({ name: "calendar", ok: true });
  }
  if (inbox) {
    data.email = compactEmails(inbox.counts, inbox.waiting);
    notes.push({ name: "email", ok: true });
  }
  if (tracker === null) notes.push({ name: "tracker", ok: false, detail: "the tracker sheet isn't set up" });
  else if (tracker) {
    data.tracker = compactTracker(tracker.tasks, tracker.followups, today);
    notes.push({ name: "tracker", ok: true });
  }
  if (meetings === null) notes.push({ name: "meetings", ok: false, detail: "meeting notes haven't been allowed" });
  else if (meetings) {
    data.recent_meetings = compactMeetings(meetings);
    notes.push({ name: "meetings", ok: true });
  }
  if (accounts === null) notes.push({ name: "accounts", ok: false, detail: "Tally isn't connected" });
  else if (accounts) {
    data.accounts = accounts;
    notes.push({ name: "accounts", ok: accounts.some((c) => !("unavailable" in c)) });
  }

  return { today, sources: notes, data };
}

/** Anything at all to analyze? A snapshot of nothing but "not connected" isn't worth a request. */
export const hasAnything = (g: Gathered): boolean => g.sources.some((s) => s.ok);

// ---------- the real sources ----------

const realSources: Sources = {
  calendar: () => getEventsForToday(),
  async inbox() {
    const [counts, reply] = await Promise.all([getInboxCounts(), emailsNeedingReply({ days: 7, max: 12 })]);
    return { counts, waiting: reply.items };
  },
  async tracker() {
    if (!(await trackerConfigured())) return null;
    const [tasks, followups] = await Promise.all([listTasks({ status: "todo" }), listFollowupsDue(1)]);
    return { tasks, followups };
  },
  async meetings() {
    const status = await getConnectionStatus();
    if (status.state !== "connected" || !status.groups.find((g) => g.id === "meet")?.granted) return null;
    return listRecentMeetings({ days: 7, max: 5 });
  },
  async accounts() {
    const companies = await chosenCompanies();
    if (companies.length === 0) return null;
    return Promise.all(
      companies.map(async (company) => {
        try {
          const { books, words } = await companyBooks(company, { timeoutMs: 20_000 });
          return compactCompany(books, cleanWords(words));
        } catch (e) {
          return { company, unavailable: problemFromTally(e).title };
        }
      })
    );
  },
};
