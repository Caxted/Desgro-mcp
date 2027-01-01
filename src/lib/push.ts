/**
 * Notifications on the owner's phone or computer, also when the app is closed ("web push").
 *
 *   turning on   the browser gives an address of its own maker's push service; it is saved here, sealed
 *   every 5 min  Upstash QStash calls /api/push/run (Vercel's free plan can only run something once a day)
 *   each run     sends what is due, each thing once: meetings about to start and timed reminders, at 8 in the
 *                morning the tasks and follow-ups that are due, and at 8 in the evening tomorrow's calendar
 *
 * What is sent is encrypted for that one browser: Google, Apple or Mozilla only pass it on.
 */
import { createHmac } from "node:crypto";
import { generateVAPIDKeys, sendNotification, type PushSubscription } from "web-push";
import { getEventsForToday, getUpcomingEvents } from "@/lib/calendar";
import { listFollowupsDue, listTasks } from "@/lib/domain";
import { count, startTime } from "@/lib/format";
import { appOrigin } from "@/lib/origin";
import { REMINDER_TITLE, buildReminders, istDate } from "@/lib/reminders";
import { openSecret, sealSecret } from "@/lib/secrets";
import { isEmailAllowed, parseAllowedEmails, usableSecret } from "@/lib/session";
import { getStore, storeIsDurable } from "@/lib/store";

const KEYS = "push:keys";
const DEVICES = "push:devices";
const TEN_YEARS = 10 * 365 * 24 * 3600;
const MAX_DEVICES = 10;
/** Checked every 5 minutes, so the notice comes 15 to 20 minutes before a meeting. */
const LEAD_MINUTES = 20;
/** The hours (India) at which today's to-do list and tomorrow's calendar are announced. */
const MORNING_HOUR = 8;
const EVENING_HOUR = 20;
const SCHEDULE_ID = "desgro-alerts";

/** `ttl`: for how many seconds the push service keeps trying a phone that is off (15 minutes if not said). */
export type Notice = { title: string; body: string; url: string; tag: string; ttl?: number };
export type Device = { email: string; subscription: PushSubscription };
type Keys = { publicKey: string; privateKey: string };
/** Resolves if the push service took it; rejects with its `statusCode` if not. */
export type Send = (device: Device, notice: Notice, keys: Keys) => Promise<unknown>;

const secret = () => usableSecret(process.env.SESSION_SECRET);
const qstashToken = () => process.env.QSTASH_TOKEN?.trim() || null;

/** Can this site send notifications while the app is closed? */
export function pushReady(): boolean {
  return Boolean(secret() && qstashToken() && storeIsDurable() && appOrigin().startsWith("https://"));
}

// ---------- what is saved ----------

async function readSealed<T>(key: string): Promise<T | null> {
  const s = secret();
  const sealed = s ? await getStore().get(key) : null;
  const plain = sealed && s ? openSecret(sealed, s) : null; // null too if SESSION_SECRET changed: the owner turns it on again
  return plain ? (JSON.parse(plain) as T) : null;
}

async function saveSealed(key: string, value: unknown): Promise<void> {
  const s = secret();
  if (!s) throw new Error("SESSION_SECRET is not configured");
  await getStore().set(key, sealSecret(JSON.stringify(value), s));
}

/** This site's own key pair, which proves to the push services that a notice comes from here. Made once. */
async function keys(): Promise<Keys> {
  const had = await readSealed<Keys>(KEYS);
  if (had) return had;
  const made = generateVAPIDKeys();
  const s = secret();
  if (!s) throw new Error("SESSION_SECRET is not configured");
  // Two requests at once must end up with the same pair.
  if (await getStore().setIfAbsent(KEYS, sealSecret(JSON.stringify(made), s), TEN_YEARS)) return made;
  const theirs = await readSealed<Keys>(KEYS);
  if (theirs) return theirs;
  await saveSealed(KEYS, made); // what was there can't be opened any more
  return made;
}

export const publicKey = async () => (await keys()).publicKey;
const devices = async () => (await readSealed<Device[]>(DEVICES)) ?? [];

// The address comes from a browser, and this server will call it: only the real push services are accepted.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];

/** Checks what a browser sent. Null if it isn't a push address. */
export function cleanSubscription(raw: unknown): PushSubscription | null {
  const { endpoint, keys: k } = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 1000 || typeof k?.p256dh !== "string" || typeof k.auth !== "string") return null;
  if (!/^[\w-]{80,100}={0,2}$/.test(k.p256dh) || !/^[\w-]{20,30}={0,2}$/.test(k.auth)) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.port || !PUSH_HOSTS.some((h) => h.test(url.hostname))) return null;
  } catch {
    return null;
  }
  return { endpoint, keys: { p256dh: k.p256dh, auth: k.auth } };
}

// ---------- the clock ----------

/** What QStash shows when it calls. Made from SESSION_SECRET, so there is nothing more to set up. */
export function runToken(): string | null {
  const s = secret();
  return s ? createHmac("sha256", s).update("desgro-mcp/push-run").digest("base64url") : null;
}

/** Asks QStash to call every 5 minutes. Doing it again only updates the same schedule. */
async function startClock(fetchImpl: typeof fetch): Promise<void> {
  const base = (process.env.QSTASH_URL?.trim() || "https://qstash.upstash.io").replace(/\/+$/, "");
  const res = await fetchImpl(`${base}/v2/schedules/${appOrigin()}/api/push/run`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${qstashToken()}`,
      "Upstash-Cron": "*/5 * * * *",
      "Upstash-Schedule-Id": SCHEDULE_ID,
      "Upstash-Retries": "0", // the next call is only five minutes away
      "Upstash-Forward-Authorization": `Bearer ${runToken()}`,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`QStash answered ${res.status}`);
}

// ---------- on and off ----------

const sendNow: Send = (device, { ttl = 15 * 60, ...notice }, k) =>
  sendNotification(device.subscription, JSON.stringify(notice), {
    vapidDetails: { subject: appOrigin(), publicKey: k.publicKey, privateKey: k.privateKey },
    TTL: ttl, // a phone that was off doesn't get told about a meeting that is long over
    urgency: "high",
    timeout: 10_000,
  });

export async function addDevice(device: Device, { send = sendNow, fetchImpl = fetch }: { send?: Send; fetchImpl?: typeof fetch } = {}): Promise<void> {
  await startClock(fetchImpl);
  // The first notice also proves that it works, so a device is saved only if it was taken.
  await send(device, { title: "Notifications are on", body: "You'll hear from Nila about meetings and reminders, even when the app is closed.", url: "/", tag: "dg-on" }, await keys());
  const others = (await devices()).filter((d) => d.subscription.endpoint !== device.subscription.endpoint);
  await saveSealed(DEVICES, [...others, device].slice(-MAX_DEVICES));
}

export async function removeDevice(endpoint: string): Promise<void> {
  await saveSealed(DEVICES, (await devices()).filter((d) => d.subscription.endpoint !== endpoint));
}

// ---------- one run ----------

const indiaHour = (now: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(now));

type Due = { once: string; notice: Notice };

/** The first four lines, and how many more there are. */
const listed = (lines: string[]) => [...lines.slice(0, 4), ...(lines.length > 4 ? [`and ${lines.length - 4} more`] : [])].join("\n");

/** The tasks and follow-ups that are due, as one notice. Nothing if the tracker can't be read: meetings must still go out. */
async function todoNotice(now: Date): Promise<Due[]> {
  try {
    const [tasks, followups] = await Promise.all([listTasks({ status: "all" }), listFollowupsDue(1)]);
    const due = buildReminders({ now, tasks, followups }, { limit: 200 });
    if (!due.length) return [];
    const once = `todo:${istDate(now)}`;
    return [{ once, notice: { title: `${count(due.length, "thing")} to do today`, body: listed(due.map((r) => r.headline)), url: "/", tag: once, ttl: 6 * 3600 } }];
  } catch (e) {
    console.error("[push] tracker:", e instanceof Error ? e.message : e);
    return [];
  }
}

/** What is due now, with the name under which it is remembered as sent. */
async function dueNotices(now: Date): Promise<Due[]> {
  const soon = buildReminders({ now, events: await getEventsForToday() }, { leadMinutes: LEAD_MINUTES, limit: 50 }).filter(
    (r) => r.kind === "meeting_soon" || (r.kind === "reminder" && r.notify)
  );
  const out: Due[] = soon.map((r) => ({
    once: r.id,
    notice: { title: r.headline, body: r.detail, url: r.href && /^https:\/\//i.test(r.href) ? r.href : "/", tag: r.id, ...(r.kind === "reminder" ? { ttl: 3600 } : {}) },
  }));

  if (indiaHour(now) === MORNING_HOUR) out.push(...(await todoNotice(now)));

  if (indiaHour(now) === EVENING_HOUR) {
    const day = istDate(new Date(now.getTime() + 24 * 3600_000));
    const events = (await getUpcomingEvents(2)).filter((e) => !e.all_day && !Number.isNaN(Date.parse(e.start)) && istDate(new Date(e.start)) === day);
    if (events.length) {
      const reminders = events.filter((e) => REMINDER_TITLE.test(e.title ?? "")).length;
      const meetings = events.length - reminders;
      const what = [meetings ? count(meetings, "meeting") : "", reminders ? count(reminders, "reminder") : ""].filter(Boolean).join(" and ");
      const lines = events.map((e) => `${startTime(e.start)}  ${(e.title || "(no title)").slice(0, 80)}`);
      out.push({ once: `tomorrow:${day}`, notice: { title: `Tomorrow: ${what}`, body: listed(lines), url: "/", tag: `tomorrow:${day}` } });
    }
  }
  return out;
}

/** Sends what is due to every device, each thing once. Returns how many notices went out. */
export async function runPush({ now = new Date(), send = sendNow }: { now?: Date; send?: Send } = {}): Promise<number> {
  const allowed = parseAllowedEmails(process.env.ALLOWED_EMAILS);
  // Someone taken off the list stops hearing about the owner's day at once.
  let to = (await devices()).filter((d) => isEmailAllowed(d.email, allowed));
  if (!to.length) return 0;

  let sent = 0;
  const store = getStore();
  for (const { once, notice } of await dueNotices(now)) {
    const mark = `push:sent:${once}`;
    if (!(await store.setIfAbsent(mark, "1", 36 * 3600))) continue;
    const k = await keys();
    const results = await Promise.allSettled(to.map((d) => send(d, notice, k)));
    // 404 and 410: that browser removed the app or its permission.
    const gone = to.filter((_, i) => {
      const r = results[i];
      return r.status === "rejected" && [404, 410].includes((r.reason as { statusCode?: number })?.statusCode ?? 0);
    });
    for (const d of gone) await removeDevice(d.subscription.endpoint);
    to = to.filter((d) => !gone.includes(d));
    if (results.some((r) => r.status === "fulfilled")) sent++;
    else if (to.length) await store.del(mark); // nobody got it: try again in five minutes
  }
  return sent;
}
