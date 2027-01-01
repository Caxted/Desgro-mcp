import Link from "next/link";
import { Suspense } from "react";
import {
  Callout,
  Card,
  DashGridSkeleton,
  Empty,
  GlanceSkeleton,
  LinkButton,
  Pill,
  ProblemCallout,
  SectionProblem,
  SkeletonCard,
  type Tone,
} from "@/components/ui";
import { KpiGrid } from "@/components/accounts-ui";
import BriefingCard from "./briefing-card";
import { AlertsToggle } from "@/components/meeting-alerts";
import { Icon } from "@/components/icons";
import WhatsAppLink from "@/components/whatsapp-link";
import { whenText } from "@/lib/edits/times";
import { meetInvite } from "@/lib/whatsapp";
import { requireSession, sessionSecret } from "@/lib/auth";
import { loadBriefing } from "@/lib/analysis/saved";
import { chatConfigured } from "@/lib/chat/config";
import { PROVIDER_INFO } from "@/lib/ai/providers";
import { getProvider, getServiceKey } from "@/lib/settings";
import { todayIST } from "@/lib/dates";
import { demoBriefing, demoNow } from "@/lib/demo-data";
import type { RowWithClient } from "@/lib/domain";
import {
  loadAccounts,
  loadEvents,
  loadFollowups,
  loadInbox,
  loadMeetings,
  loadStatus,
  loadTasks,
  trackerConfigured,
} from "@/lib/dashboard-data";
import {
  count,
  duration,
  eventPhases,
  firstName,
  greeting,
  initials,
  isOverdue,
  longDate,
  shortDate,
  shortDayTime,
  startTime,
  waiting,
} from "@/lib/format";
import { MEET_CONNECT_HREF, problemFrom, problemFromStatus, problemFromTally, TRACKER_PROBLEM } from "@/lib/problems";
import { buildReminders, type Reminder } from "@/lib/reminders";
import type { Snapshot } from "@/lib/tally/books";
import { tallyConfigured } from "@/lib/tally/service";

export const dynamic = "force-dynamic";

/** How many rows each list shows. The rest is one question to Claude away. */
const MAX_ROWS = 8;

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession("/");
  const demo = (await searchParams).demo === "1";
  // The accounts come first on this page, and they don't depend on Google, so this is decided before anything else streams in.
  const withAccounts = demo || (await tallyConfigured());

  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <h1>
            {greeting()}, {firstName(session.name)}
          </h1>
          <p className="sub">{longDate()}</p>
        </div>
        {!demo && (
          <div className="page-actions">
            <LinkButton href="/chat" variant="secondary">
              <Icon name="sparkle" size={17} />
              Ask Nila
            </LinkButton>
          </div>
        )}
      </header>

      {/* 0. One button that reads everything once and writes a short briefing. Nothing runs until it is pressed. */}
      <section className="home-section" aria-label="Daily briefing">
        <Suspense fallback={<SkeletonCard rows={2} />}>
          <BriefingSection demo={demo} />
        </Suspense>
      </section>

      {/* 1. The business. Either the numbers, or one clear reminder to connect them. */}
      {withAccounts ? (
        <section className="home-section" aria-labelledby="biz-title">
          <div className="section-head">
            <h2 id="biz-title" className="section-title">
              Your business
            </h2>
            <Link className="link" href={demo ? "/accounts?demo=1" : "/accounts"}>
              Open accounts
            </Link>
          </div>
          {/* Tally can be slow (it is a program on another computer), so the numbers load on their own and never hold the rest up. */}
          <Suspense
            fallback={
              <div className="biz-grid">
                <SkeletonCard rows={4} />
                <SkeletonCard rows={4} />
              </div>
            }
          >
            <BusinessCards demo={demo} />
          </Suspense>
        </section>
      ) : (
        <section className="home-section" aria-label="Your business">
          <Callout
            tone="info"
            title="Connect your accounts (Tally)"
            actions={
              <LinkButton href="/setup#tally">
                <Icon name="rupee" size={17} />
                Connect Tally
              </LinkButton>
            }
          >
            Your cash and bank, what customers owe you, stock, sales and profit for each company would show up right here, above
            your day. It takes a few minutes with whoever looks after the office computer.
          </Callout>
        </section>
      )}

      {/* 2. The day: today's numbers, then the lists. */}
      <section className="home-section" aria-labelledby="day-title">
        <div className="section-head">
          <h2 id="day-title" className="section-title">
            Your day
          </h2>
        </div>
        <Suspense fallback={<GlanceSkeleton />}>
          <Glance demo={demo} />
        </Suspense>
        <Suspense fallback={<DashGridSkeleton />}>
          <DashboardBody demo={demo} />
        </Suspense>
      </section>
    </div>
  );
}

// ---------- the Analyze button's card ----------

async function BriefingSection({ demo }: { demo: boolean }) {
  if (demo) return <BriefingCard initial={demoBriefing()} configured={false} demo />;
  const secret = sessionSecret();
  // Both are quick reads of saved settings. If either can't be read the card still shows, without a saved briefing.
  const [configured, saved, provider, sarvam] = await Promise.all([
    chatConfigured(),
    secret ? loadBriefing(secret).catch(() => null) : null,
    getProvider(),
    getServiceKey("sarvam").catch(() => null),
  ]);
  return <BriefingCard initial={saved ?? null} configured={configured} demo={false} ai={PROVIDER_INFO[provider]} voice={Boolean(sarvam)} />;
}

// ---------- the row of numbers under the greeting ----------

type Stat = { label: string; value: number | null; icon: "calendar" | "mail" | "list" | "bell"; href: string };

async function Glance({ demo }: { demo: boolean }) {
  const status = await loadStatus(demo);
  if (status.state !== "connected") return null;

  const withTracker = demo || (await trackerConfigured());
  const [events, inbox, tasks, followups] = await Promise.all([
    loadEvents(demo),
    loadInbox(demo),
    withTracker ? loadTasks(demo) : null,
    withTracker ? loadFollowups(demo) : null,
  ]);

  // A number that couldn't be loaded shows a dash, not a misleading zero.
  const stats: Stat[] = [
    { label: "Events today", value: events.ok ? events.data.length : null, icon: "calendar", href: "#schedule" },
    { label: "Emails to reply to", value: inbox.ok ? inbox.data.reply.items.length : null, icon: "mail", href: "#inbox" },
  ];
  if (tasks) stats.push({ label: "Open tasks", value: tasks.ok ? tasks.data.length : null, icon: "list", href: "#tasks" });
  if (followups) stats.push({ label: "Follow-ups due", value: followups.ok ? followups.data.length : null, icon: "bell", href: "#followups" });

  return (
    <ul className="glance" aria-label="Today at a glance">
      {stats.map((t) => (
        <li key={t.label}>
          <a className="stat" href={t.href}>
            <span className="stat-icon" aria-hidden="true">
              <Icon name={t.icon} size={18} />
            </span>
            <span className="stat-num">{t.value === null ? "–" : t.value.toLocaleString("en-IN")}</span>
            <span className="stat-label">{t.label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

// ---------- everything below the greeting ----------

async function DashboardBody({ demo }: { demo: boolean }) {
  const status = await loadStatus(demo);

  // Nothing else can work until Google is linked, so that is the only thing on the page.
  if (status.state !== "connected") return <ProblemCallout problem={problemFromStatus(status)} />;

  // One column on a phone, two on a wide screen: what needs you on the left, the lists you work through on the right.
  return (
    <div className="dash">
      <div className="dash-main">
        <RemindersCard demo={demo} />
        <ScheduleCard demo={demo} />
        <InboxCard demo={demo} />
      </div>
      <div className="dash-side">
        <TrackerCards demo={demo} />
        {/* Meet is slower than the rest (a few calls per meeting), so it loads on its own and never holds the page up. */}
        <Suspense fallback={<SkeletonCard rows={2} />}>
          <MeetingsCard demo={demo} granted={status.groups.find((g) => g.id === "meet")?.granted ?? false} />
        </Suspense>
        <AskCard />
      </div>
    </div>
  );
}

// ---------- what needs you right now ----------

/** How many reminders the card shows. The rest is one question to Claude away. */
const REMINDER_ROWS = 5;

/** The same colours the lists below use: red for overdue, amber for "today" and "soon", green for "on now". */
function reminderTone(r: Reminder): Tone | undefined {
  switch (r.kind) {
    case "task_overdue":
    case "followup_overdue":
      return "bad";
    case "meeting_soon":
    case "reminder":
    case "task_due_today":
    case "followup_due":
      return "warn";
    case "meeting_now":
      return "ok";
    default:
      return r.urgency === "medium" ? "warn" : undefined;
  }
}

async function RemindersCard({ demo }: { demo: boolean }) {
  const withTracker = demo || (await trackerConfigured());
  const [events, inbox, tasks, followups] = await Promise.all([
    loadEvents(demo),
    loadInbox(demo),
    withTracker ? loadTasks(demo) : null,
    withTracker ? loadFollowups(demo) : null,
  ]);

  const reminders = buildReminders(
    {
      now: demo ? demoNow() : undefined,
      events: events.ok ? events.data : [],
      tasks: tasks?.ok ? tasks.data : [],
      followups: followups?.ok ? followups.data : [],
      waiting: inbox.ok ? inbox.data.reply.items : [],
    },
    { limit: 50 }
  );
  const shown = reminders.slice(0, REMINDER_ROWS);
  const couldntCheck = [events, inbox, tasks, followups].some((r) => r && !r.ok);

  return (
    <Card
      title="Needs your attention"
      icon="bell"
      count={reminders.length || undefined}
      aside={
        reminders.length > shown.length ? (
          <span className="hide-sm">Top {shown.length} · ask Nila for the rest</span>
        ) : undefined
      }
    >
      {shown.length === 0 ? (
        <Empty>
          {couldntCheck
            ? "Nothing urgent in what could be checked. The cards below say what's missing."
            : "You're all caught up. Nothing needs you right now."}
        </Empty>
      ) : (
        <ul className="rows">
          {shown.map((r) => (
            <li className="row" key={r.id}>
              <div className="row-main">
                <p className="row-title">{r.title}</p>
                <p className="row-meta">{r.detail}</p>
              </div>
              <div className="row-aside">
                <Pill tone={reminderTone(r)} dot={r.kind === "meeting_now"}>{r.label}</Pill>
                {r.href && (
                  <LinkButton href={r.href} variant="secondary" small external>
                    {r.actionLabel ?? "Open"}
                  </LinkButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <AlertsToggle />
    </Card>
  );
}

async function ScheduleCard({ demo }: { demo: boolean }) {
  const events = await loadEvents(demo);
  if (!events.ok) {
    return <SectionProblem title="Today's schedule" icon="calendar" problem={problemFrom(events.error, "calendar")} />;
  }

  const list = events.data;
  const phases = eventPhases(list, demo ? demoNow() : undefined);

  return (
    <Card id="schedule" title="Today's schedule" icon="calendar" count={list.length || undefined}>
      {list.length === 0 ? (
        <Empty>Nothing is scheduled today. A clear day.</Empty>
      ) : (
        <ul className="rows">
          {list.map((e, i) => {
            const meta = [e.location, e.guests > 0 ? count(e.guests, "guest") : ""].filter(Boolean).join(" · ");
            return (
              <li className="row" key={e.id || i}>
                <span className="row-time">
                  <span className="row-time-main">{startTime(e.start)}</span>
                  {duration(e.start, e.end) && <span>{duration(e.start, e.end)}</span>}
                </span>
                <div className="row-main">
                  <p className="row-title">
                    {e.title}
                    {phases[i] === "now" && (
                      <span className="inline-pill">
                        <Pill tone="ok" dot>
                          Now
                        </Pill>
                      </span>
                    )}
                    {phases[i] === "next" && (
                      <span className="inline-pill">
                        <Pill tone="info">Next</Pill>
                      </span>
                    )}
                  </p>
                  {meta && <p className="row-meta">{meta}</p>}
                </div>
                {e.meet_link && (
                  <div className="row-aside">
                    <LinkButton href={e.meet_link} variant="secondary" small external>
                      <Icon name="video" size={15} />
                      Join
                    </LinkButton>
                    <WhatsAppLink
                      text={meetInvite({ title: e.title, when: whenText(e.start, e.end), url: e.meet_link })}
                      label="WhatsApp"
                      className="btn btn-ghost btn-sm"
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

async function InboxCard({ demo }: { demo: boolean }) {
  const inbox = await loadInbox(demo);
  if (!inbox.ok) {
    return <SectionProblem title="Needs your reply" icon="mail" problem={problemFrom(inbox.error, "inbox")} />;
  }

  const { counts, reply } = inbox.data;
  const items = reply.items;

  return (
    <Card
      id="inbox"
      title="Needs your reply"
      icon="mail"
      count={items.length || undefined}
      aside={
        <>
          {counts.unread_threads.toLocaleString("en-IN")} unread<span className="hide-sm"> in your inbox</span>
        </>
      }
      foot={`Checked ${count(reply.threads_scanned, "recent conversation")} from the last ${reply.window_days} days. Newsletters and automatic emails are skipped.`}
    >
      {items.length === 0 ? (
        <Empty>You&apos;re all caught up. Nothing looks like it&apos;s waiting on you.</Empty>
      ) : (
        <ul className="rows">
          {items.map((m) => {
            const who = m.from.name || m.from.email || "Unknown sender";
            return (
              <li className="row row-link" key={m.thread_id}>
                <span className="avatar-sm" aria-hidden="true">
                  {initials(who)}
                </span>
                <div className="row-main">
                  <p className="row-title clamp1">
                    {m.link ? (
                      <a className="stretch" href={m.link} target="_blank" rel="noreferrer">
                        {who}
                      </a>
                    ) : (
                      who
                    )}
                  </p>
                  <p className="row-meta clamp1">
                    {m.subject}
                    {m.snippet ? ` — ${m.snippet}` : ""}
                  </p>
                </div>
                <div className="row-aside">
                  <Pill tone={m.waiting_days >= 3 ? "warn" : undefined}>
                    {m.waiting_days <= 0 ? "Today" : `Waiting ${waiting(m.waiting_days)}`}
                  </Pill>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ---------- the company's accounts (Tally) ----------

async function BusinessCards({ demo }: { demo: boolean }) {
  const accounts = await loadAccounts(demo);
  if (!accounts.ok) return <SectionProblem title="Your accounts" icon="rupee" problem={problemFromTally(accounts.error)} />;
  return (
    <div className="biz-grid">
      {accounts.data.map((a) =>
        a.ok ? (
          <BusinessCard key={a.company} snap={a.snapshot} demo={demo} />
        ) : (
          <SectionProblem key={a.company} title={a.company} icon="rupee" problem={problemFromTally(a.error)} />
        )
      )}
    </div>
  );
}

/** One company: the four figures an owner looks at first, how the year is going, and a way into the detail. */
function BusinessCard({ snap, demo }: { snap: Snapshot; demo: boolean }) {
  const href = `/accounts?company=${encodeURIComponent(snap.company)}${demo ? "&demo=1" : ""}`;
  return (
    <Card
      title={snap.company}
      icon="rupee"
      aside={<span className="hide-sm">As on {shortDate(snap.as_on)}</span>}
      foot={
        <>
          {snap.warnings.length > 0 && (
            <p className="foot-warn">
              {snap.warnings[0]}
              {snap.warnings.length > 1 ? ` (and ${snap.warnings.length - 1} more)` : ""}
            </p>
          )}
          <Link className="link" href={href}>
            Profit &amp; loss, stock, sales and more
          </Link>
        </>
      }
    >
      <KpiGrid snap={snap} />
    </Card>
  );
}

// ---------- past Google Meet calls ----------

async function MeetingsCard({ demo, granted }: { demo: boolean; granted: boolean }) {
  // The permission is optional, so until it is allowed this card is an invitation, not an error.
  if (!demo && !granted) {
    return (
      <Card title="Recent meetings" icon="video">
        <Empty>
          Allow meeting notes to see your recent Google Meet calls here, and to ask Nila what was decided in them.
        </Empty>
        <div className="btn-row">
          <LinkButton href={MEET_CONNECT_HREF} variant="secondary" small>
            Allow meeting notes
          </LinkButton>
        </div>
      </Card>
    );
  }

  const meetings = await loadMeetings(demo);
  if (!meetings.ok) {
    return <SectionProblem title="Recent meetings" icon="video" problem={problemFrom(meetings.error, "meet")} />;
  }

  const list = meetings.data;
  const canAsk = !demo && (await chatConfigured());
  const withTranscript = list.filter((m) => m.has_transcript).length;

  return (
    <Card
      title="Recent meetings"
      icon="video"
      count={list.length || undefined}
      aside={list.length > 0 ? <span className="hide-sm">Last 7 days</span> : undefined}
      foot={
        list.length > 0 && withTranscript === 0
          ? "None of these has a transcript. Google only writes one when transcription was turned on during the call, which usually needs a paid Google Workspace plan."
          : undefined
      }
    >
      {list.length === 0 ? (
        <Empty>No Google Meet calls in the last 7 days.</Empty>
      ) : (
        <ul className="rows">
          {list.map((m) => {
            const meta = [shortDayTime(m.start), m.ongoing ? "" : m.minutes ? `${m.minutes} min` : ""].filter(Boolean).join(" · ");
            const ask = `What were the action items from the meeting "${m.title.slice(0, 80)}" on ${shortDayTime(m.start)}?`;
            return (
              <li className="row" key={m.id}>
                <div className="row-main">
                  <p className="row-title">{m.title}</p>
                  <p className="row-meta">{meta}</p>
                </div>
                <div className="row-aside">
                  {m.ongoing ? (
                    <Pill tone="ok" dot>
                      Live
                    </Pill>
                  ) : m.has_transcript ? (
                    <Pill tone="ok">Transcript</Pill>
                  ) : m.has_transcript === false ? (
                    <Pill>No transcript</Pill>
                  ) : null}
                  {canAsk && m.has_transcript && (
                    <LinkButton href={`/chat?q=${encodeURIComponent(ask)}`} variant="secondary" small>
                      Action items
                    </LinkButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ---------- tasks and follow-ups (the Google Sheet) ----------

const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };

/** Soonest first (no date last), then high priority first. */
function soonestFirst(a: RowWithClient, b: RowWithClient): number {
  const da = a.due_date || "9999-99-99";
  const db = b.due_date || "9999-99-99";
  if (da !== db) return da < db ? -1 : 1;
  return (PRIORITY_ORDER[a.priority ?? "medium"] ?? 1) - (PRIORITY_ORDER[b.priority ?? "medium"] ?? 1);
}

function DueTag({ due }: { due: string }) {
  if (!due) return null;
  const today = todayIST();
  if (isOverdue(due, today)) return <Pill tone="bad">Overdue</Pill>;
  if (due === today) return <Pill tone="warn">Today</Pill>;
  return <Pill>{shortDate(due)}</Pill>;
}

async function TrackerCards({ demo }: { demo: boolean }) {
  if (!demo && !(await trackerConfigured())) return <ProblemCallout problem={TRACKER_PROBLEM} />;

  const [followups, tasks] = await Promise.all([loadFollowups(demo), loadTasks(demo)]);

  // One broken sheet would otherwise show the same problem twice.
  if (!followups.ok && !tasks.ok) {
    return <SectionProblem title="Your tracker" icon="sheet" problem={problemFrom(tasks.error, "tracker")} />;
  }

  return (
    <>
      {followups.ok ? (
        <FollowupsCard rows={followups.data} />
      ) : (
        <SectionProblem title="Follow-ups due" icon="bell" problem={problemFrom(followups.error, "tracker")} />
      )}
      {tasks.ok ? (
        <TasksCard rows={tasks.data} />
      ) : (
        <SectionProblem title="Open tasks" icon="list" problem={problemFrom(tasks.error, "tracker")} />
      )}
    </>
  );
}

function FollowupsCard({ rows }: { rows: RowWithClient[] }) {
  const sorted = [...rows].sort(soonestFirst);
  const shown = sorted.slice(0, MAX_ROWS);
  return (
    <Card
      id="followups"
      title="Follow-ups due"
      icon="bell"
      count={rows.length || undefined}
      foot={rows.length > shown.length ? `Showing ${shown.length} of ${rows.length}. Ask Nila for the rest.` : undefined}
    >
      {shown.length === 0 ? (
        <Empty>No follow-ups are due. Nice.</Empty>
      ) : (
        <ul className="rows">
          {shown.map((f) => (
            <li className="row" key={f.id}>
              <div className="row-main">
                <p className="row-title">{f.note}</p>
                {f.client_name && <p className="row-meta">{f.client_name}</p>}
              </div>
              <div className="row-aside">
                <DueTag due={f.due_date} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function TasksCard({ rows }: { rows: RowWithClient[] }) {
  const sorted = [...rows].sort(soonestFirst);
  const shown = sorted.slice(0, MAX_ROWS);
  return (
    <Card
      id="tasks"
      title="Open tasks"
      icon="list"
      count={rows.length || undefined}
      foot={rows.length > shown.length ? `Showing ${shown.length} of ${rows.length}. Ask Nila for the rest.` : undefined}
    >
      {shown.length === 0 ? (
        <Empty>Nothing on your list.</Empty>
      ) : (
        <ul className="rows">
          {shown.map((t) => {
            const meta = [t.client_name, t.priority === "high" ? "High priority" : ""].filter(Boolean).join(" · ");
            return (
              <li className="row" key={t.id}>
                <div className="row-main">
                  <p className="row-title">{t.title}</p>
                  {meta && <p className="row-meta">{meta}</p>}
                </div>
                <div className="row-aside">
                  <DueTag due={t.due_date} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ---------- hints ----------

const ASK_IDEAS = [
  "What's on my calendar this week?",
  "Which emails need a reply?",
  "Move my 3 pm meeting to tomorrow",
  "Add a task: send the quote",
];

function AskCard() {
  return (
    <Card
      title="Ask Nila"
      icon="sparkle"
      foot={
        <>
          Anything that changes something waits for your OK first.{" "}
          <Link className="link" href="/chat">
            Open Nila
          </Link>
        </>
      }
    >
      <ul className="prompts">
        {ASK_IDEAS.map((idea) => (
          <li key={idea}>
            <Link href={`/chat?q=${encodeURIComponent(idea)}`}>{idea}</Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
