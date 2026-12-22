/**
 * Sample data for `/?demo=1`. It lets you (or a client) see what a full day looks like without
 * showing a real inbox or calendar, and it is what the screenshots used to check the design are made from.
 * Only signed-in owners can open the page, and nothing here ever touches Google.
 */
import type { RowWithClient } from "@/lib/domain";
import type { NeedsReplyItem } from "@/lib/gmail-parse";
import { groupStatus, SCOPE_GROUPS } from "@/lib/scopes";
import { todayIST } from "@/lib/dates";
import type { Briefing } from "@/lib/analysis/briefing";
import type { ConnectionStatus } from "@/lib/google";
import { snapshot, type Books } from "@/lib/tally/books";
import { financialYearStart } from "@/lib/tally/requests";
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

/** A sample briefing, so the Today card can be seen without spending anything. */
export function demoBriefing(): Briefing {
  return {
    at: new Date().toISOString(),
    model: "sample",
    text: [
      "## Right now",
      "- The 3:30 PM design review starts soon, and two clients are waiting on a reply: Priya (quote) and Arjun (delivery date).",
      "- Two tasks are overdue: send the revised quote, and book the site visit.",
      "## Money",
      "- Sample Motors: ₹13,00,000 in cash and bank, profit so far this year ₹12,90,000. Customers owe ₹4,50,000, mostly Customer One.",
      "- Sample Developers: ₹9,00,000 in the bank and a loss of ₹1,80,000 so far this year. Suppliers are owed ₹12,50,000.",
      "## Worth a look",
      "- Customer One owes ₹3,00,000 and also emailed today. It may be about that payment.",
      "## Next steps",
      "- Reply to Priya and Arjun before the review.",
      "- Chase Customer One for the ₹3,00,000.",
    ].join("\n"),
    usage: { input: 0, output: 0 },
    sources: [],
  };
}

// ---------- sample accounts (two made-up companies) ----------

type SampleLedger = [name: string, group: string, creditPositive: number];

/** Each sample group and the group above it, so a ledger's chain can be built the way Tally's groups work. */
const SAMPLE_GROUP_PARENT: Record<string, string> = {
  "Bank Accounts": "Current Assets",
  "Cash-in-Hand": "Current Assets",
  "Sundry Debtors": "Current Assets",
  "Sundry Creditors": "Current Liabilities",
  "Plant and Machinery": "Fixed Assets",
  Hatchbacks: "Vehicles",
  SUVs: "Vehicles",
};

function sampleChain(group: string): string[] {
  const chain: string[] = [];
  for (let g: string | undefined = group; g && chain.length < 10; g = SAMPLE_GROUP_PARENT[g]) chain.push(g);
  return chain;
}

function sampleBooks(
  company: string,
  ledgers: SampleLedger[],
  stock: { name: string; group: string; opening: number; closing: number; quantity: number; unit: string }[]
): Books {
  const asOn = todayIST();
  return {
    company,
    asOn,
    fyStart: financialYearStart(asOn),
    ledgers: ledgers.map(([name, group, credit]) => ({ name, group, chain: sampleChain(group), credit })),
    stock: {
      opening: stock.reduce((a, i) => a + i.opening, 0),
      closing: stock.reduce((a, i) => a + i.closing, 0),
      items: stock.map((i) => ({ ...i, chain: sampleChain(i.group) })),
    },
    warnings: [],
  };
}

const SAMPLE_COMPANIES = ["Sample Motors Pvt Ltd", "Sample Developers Pvt Ltd"];

/** The companies the sample Accounts page offers. */
export const demoCompanyNames = (): string[] => [...SAMPLE_COMPANIES];

/** Sample books for the Accounts page, in the same shape as the real ones, so everything on screen is the real code on made-up numbers. */
export function demoBooks(company?: string): Books {
  if (company === SAMPLE_COMPANIES[1]) {
    return sampleBooks(
      SAMPLE_COMPANIES[1],
      [
        ["Sample Bank", "Bank Accounts", -900000],
        ["Contractor A", "Sundry Creditors", 800000],
        ["Material Supplier B", "Sundry Creditors", 450000],
        ["Flat Sales", "Sales Accounts", 7000000],
        ["Construction Cost", "Direct Expenses", -5000000],
        ["Salaries", "Indirect Expenses", -1500000],
        ["Marketing", "Indirect Expenses", -680000],
        ["Land", "Fixed Assets", -2500000],
        ["Site Office", "Fixed Assets", -300000],
      ],
      []
    );
  }
  return sampleBooks(
    SAMPLE_COMPANIES[0],
    [
      ["Cash", "Cash-in-Hand", -50000],
      ["Sample Bank", "Bank Accounts", -1250000],
      ["Customer One", "Sundry Debtors", -300000],
      ["Customer Two", "Sundry Debtors", -150000],
      ["Parts Supplier", "Sundry Creditors", 200000],
      ["Vehicle Sales", "Sales Accounts", 4000000],
      ["Spare Sales", "Sales Accounts", 600000],
      ["Service Income", "Sales Accounts", 200000],
      ["Vehicle Purchases", "Purchase Accounts", -3000000],
      ["Spare Purchases", "Purchase Accounts", -400000],
      ["Freight Inward", "Direct Expenses", -20000],
      ["Showroom Rent", "Indirect Expenses", -240000],
      ["Salaries", "Indirect Expenses", -360000],
      ["Interest Received", "Indirect Incomes", 10000],
      ["Showroom Building", "Fixed Assets", -2000000],
      ["Workshop Equipment", "Plant and Machinery", -150000],
    ],
    [
      { name: "Hatchback Model A", group: "Hatchbacks", opening: 500000, closing: 700000, quantity: 3, unit: "Nos" },
      { name: "SUV Model B", group: "SUVs", opening: 300000, closing: 500000, quantity: 1, unit: "Nos" },
      { name: "Brake Pads", group: "Spare Parts", opening: 120000, closing: 180000, quantity: 240, unit: "Nos" },
      { name: "Engine Oil", group: "Spare Parts", opening: 80000, closing: 120000, quantity: 150, unit: "Ltrs" },
    ]
  );
}

/** Sample accounts figures, worked out from the sample books the same way the real ones are. */
export function demoAccounts(): CompanySnapshot[] {
  return SAMPLE_COMPANIES.map((company) => ({ company, ok: true as const, snapshot: snapshot(demoBooks(company)) }));
}
