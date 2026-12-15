/**
 * Dates and times for calendar edits. The app works in India time (like the rest of it), so a time
 * given without an offset means IST, and everything shown to the owner is in IST.
 */
import { TIMEZONE } from "@/lib/dates";
import { timeRange } from "@/lib/format";

const IST_OFFSET = "+05:30";
const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Reads "2026-12-15T15:00:00" (India time), "2026-12-15T15:00:00+05:30" or "...Z" into epoch milliseconds.
 * Returns null for anything else, including impossible dates such as 31 February.
 */
export function parseWhen(iso: string): number | null {
  const m = ISO_DATETIME.exec(String(iso ?? "").trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s = "00", zone] = m;
  const year = Number(y);
  const month = Number(mo);
  if (month < 1 || month > 12 || Number(d) < 1 || Number(d) > daysInMonth(year, month)) return null;
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  const offset = !zone ? IST_OFFSET : zone === "Z" ? "Z" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const ms = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`);
  return Number.isNaN(ms) ? null : ms;
}

/** Epoch milliseconds as "2026-12-15T15:00:00+05:30". */
export function toIstString(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIMEZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? "00";
  return `${p("year")}-${p("month")}-${p("day")}T${p("hour")}:${p("minute")}:${p("second")}${IST_OFFSET}`;
}

/** "Mon 14 Dec", from a moment or a plain date. */
export function dayLabel(when: string): string {
  const ms = DATE_ONLY.test(when) ? Date.parse(`${when}T00:00:00Z`) : Date.parse(when);
  if (Number.isNaN(ms)) return when;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: DATE_ONLY.test(when) ? "UTC" : TIMEZONE,
  })
    .format(new Date(ms))
    .replace(",", "");
}

const dayKey = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

function addDay(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * How an event's time reads to a person:
 *   "Mon 14 Dec · 10:00 – 10:30 AM"
 *   "Mon 14 Dec 10:00 PM – Tue 15 Dec 1:00 AM"
 *   "Mon 14 Dec (all day)"  /  "Mon 14 – Wed 16 Dec (all day)"
 */
export function whenText(start: string, end: string): string {
  if (!start) return "";
  if (DATE_ONLY.test(start)) {
    // Google's end date for an all-day event is the day AFTER its last day.
    const last = end && DATE_ONLY.test(end) ? addDay(end, -1) : start;
    return last > start ? `${dayLabel(start)} to ${dayLabel(last)} (all day)` : `${dayLabel(start)} (all day)`;
  }
  const sameDay = !end || DATE_ONLY.test(end) || dayKey(start) === dayKey(end);
  if (sameDay) return `${dayLabel(start)} · ${timeRange(start, end)}`;
  return `${dayLabel(start)} ${timeRange(start)} to ${dayLabel(end)} ${timeRange(end)}`;
}
