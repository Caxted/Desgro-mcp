/**
 * Sample data for `/?demo=1`. It lets you (or a client) see what a full day looks like without
 * showing a real inbox or calendar, and it is what the screenshots used to check the design are made from.
 * Only signed-in owners can open the page, and nothing here ever touches Google.
 */
import type { RowWithClient } from "@/lib/domain";
import type { NeedsReplyItem } from "@/lib/gmail-parse";
import { groupStatus, SCOPE_GROUPS } from "@/lib/scopes";
import { todayIST } from "@/lib/dates";
import type { ConnectionStatus } from "@/lib/google";
import type { CompanySnapshot } from "@/lib/tally/service";

function ymd(offsetDays: number): string {
  const d = new Date(`${todayIST()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function at(time: string): string {
  return `${todayIST()}T${time}:00+05:30`;
}

const row = (r: Record<string, string>) => r as unknown as RowWithClient;

/** The sample day is frozen at 9:50 AM, so the 10:00 standup shows up as "starts in 10 min". */
export function demoNow(): Date {
  return new Date(`${todayIST()}T09:50:00+05:30`);
}

export function demoEvents() {
  return [
    {
      id: "demo-e1",
      title: "Team standup",
      start: at("10:00"),
      end: at("10:30"),
      link: "",
      meet_link: "https://meet.google.com/demo-standup",
      location: "",
      guests: 4,
      all_day: false,
    },
    {
      id: "demo-e2",
      title: "Campaign review with Brightside",
      start: at("14:30"),
      end: at("15:15"),
      link: "",
      meet_link: "https://meet.google.com/demo-review",
      location: "",
      guests: 2,
      all_day: false,
    },
    {
      id: "demo-e3",
      title: "Edit the Diwali reel",
      start: at("17:00"),
      end: at("18:30"),
      link: "",
      meet_link: "",
      location: "Studio",
      guests: 0,
      all_day: false,
    },
  ];
}

export function demoInbox() {
  const items: NeedsReplyItem[] = [
    {
      thread_id: "demo-t1",
      message_id: "demo-m1",
      from: { name: "Asha Menon", email: "asha@brightside.example" },
      subject: "Quote for the Diwali campaign?",
      snippet: "Hi! Could you send over the revised quote by Friday? We'd like to lock the budget before the weekend.",
      received_at: new Date().toISOString(),
      waiting_days: 2,
      unread: true,
      starred: false,
      important: true,
      addressed_to_me: true,
      has_question: true,
      link: "",
    },
    {
      thread_id: "demo-t2",
      message_id: "demo-m2",
      from: { name: "Rahul Nair", email: "rahul@kozhikode-eats.example" },
      subject: "Reel timings for next week",
      snippet: "Can we move the shoot to Thursday morning? The kitchen is closed on Wednesday.",
      received_at: new Date().toISOString(),
      waiting_days: 1,
      unread: false,
      starred: true,
      important: false,
      addressed_to_me: true,
      has_question: true,
      link: "",
    },
    {
      thread_id: "demo-t3",
      message_id: "demo-m3",
      from: { name: "Meera Joseph", email: "meera@studio-m.example" },
      subject: "Thanks for the files",
      snippet: "Got them, thank you. Quick one: do you have the logo in a transparent PNG as well?",
      received_at: new Date().toISOString(),
      waiting_days: 5,
      unread: false,
      starred: false,
      important: false,
      addressed_to_me: false,
      has_question: true,
      link: "",
    },
  ];
  return {
    counts: { unread_threads: 18, unread_messages: 24, total_threads: 1240 },
    reply: { window_days: 7, threads_scanned: 32, items },
  };
}

export function demoMeetings() {
  const day = (offset: number, time: string, minutes: number) => {
    const d = new Date(`${ymd(offset)}T${time}:00+05:30`);
    return { start: d.toISOString(), end: new Date(d.getTime() + minutes * 60000).toISOString(), minutes };
  };
  return [
    { id: "demo-m1", title: "Weekly sync with Brightside", meeting_code: "demo-sync", meet_link: "https://meet.google.com/demo-sync", ongoing: false, has_transcript: true, ...day(-1, "16:00", 38) },
    { id: "demo-m2", title: "Kickoff: Kozhikode Eats reels", meeting_code: "demo-kick", meet_link: "https://meet.google.com/demo-kick", ongoing: false, has_transcript: true, ...day(-3, "11:30", 52) },
    { id: "demo-m3", title: "Google Meet call", meeting_code: "demo-quick", meet_link: "https://meet.google.com/demo-quick", ongoing: false, has_transcript: false, ...day(-5, "15:10", 12) },
  ];
}

export function demoTasks() {
  return [
    row({ id: "dt1", title: "Send revised quote to Brightside", priority: "high", due_date: ymd(0), status: "todo", client_name: "Brightside" }),
    row({ id: "dt2", title: "Export Diwali reel in 4K", priority: "medium", due_date: ymd(1), status: "todo", client_name: "Kozhikode Eats" }),
    row({ id: "dt3", title: "Update the content calendar", priority: "low", due_date: ymd(-1), status: "todo", client_name: "" }),
  ];
}

export function demoFollowups() {
  return [
    row({ id: "df1", note: "Ask for feedback on the first cut", due_date: ymd(0), client_name: "Kozhikode Eats" }),
    row({ id: "df2", note: "Check if the invoice was paid", due_date: ymd(-2), client_name: "Studio M" }),
  ];
}

export const DEMO_STATUS: ConnectionStatus = {
  state: "connected",
  groups: groupStatus(SCOPE_GROUPS.filter((g) => !g.optional).flatMap((g) => g.scopes)),
};

/** Sample accounts for two made-up companies, so the Accounts cards can be seen without a Tally connection. */
export function demoAccounts(): CompanySnapshot[] {
  const asOn = todayIST();
  return [
    {
      company: "Sample Motors Pvt Ltd",
      ok: true,
      snapshot: {
        company: "Sample Motors Pvt Ltd",
        as_on: asOn,
        cash_and_bank: 1300000,
        receivables: 450000,
        payables: 200000,
        sales_this_year: 4800000,
        net_result: 1290000,
        stock_included: true,
        warnings: [],
      },
    },
    {
      company: "Sample Developers Pvt Ltd",
      ok: true,
      snapshot: {
        company: "Sample Developers Pvt Ltd",
        as_on: asOn,
        cash_and_bank: 900000,
        receivables: 0,
        payables: 1250000,
        sales_this_year: 7000000,
        net_result: -180000,
        stock_included: true,
        warnings: [],
      },
    },
  ];
}
