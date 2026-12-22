/**
 * Small, pure formatting helpers for the dashboard. Everything is shown in the app's
 * time zone (India), never the server's, so the page reads the same wherever it runs.
 */
import { TIMEZONE } from "@/lib/dates";

/** 0-23 in the app's time zone. */
function hourIn(now: Date): number {
  const h = new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: TIMEZONE }).format(now);
  return Number(h);
}

export function greeting(now: Date = new Date()): string {
  const h = hourIn(now);
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

/** "Priya Nair" -> "Priya". Falls back to the part of an email before the @. */
export function firstName(full: string | null | undefined): string {
  const s = (full ?? "").trim();
  if (!s) return "there";
  const word = s.includes("@") ? s.split("@")[0].split(/[._\-+]/)[0] : s.split(/\s+/)[0];
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : "there";
}

/** "Priya Nair" -> "PN". One letter for a single word or an email. */
export function initials(full: string | null | undefined): string {
  const s = (full ?? "").trim();
  if (!s) return "?";
  if (s.includes("@")) return s.charAt(0).toUpperCase();
  const words = s.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0].charAt(0) + words[words.length - 1].charAt(0) : words[0].charAt(0);
  return letters.toUpperCase();
}

/** "Monday 14 December" in the app's time zone. */
export function longDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: TIMEZONE,
  }).format(now);
}

export function count(n: number, one: string, many: string = `${one}s`): string {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}

function clock(d: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: TIMEZONE,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { h: get("hour"), m: get("minute"), dp: get("dayPeriod") };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** "10:00 – 10:30 AM", "11:30 AM – 12:15 PM", or "All day". Empty string if there is no start. */
export function timeRange(start: string, end?: string): string {
  if (!start) return "";
  if (DATE_ONLY.test(start)) return "All day";
  const s = new Date(start);
  if (isNaN(s.getTime())) return start;
  const a = clock(s);
  const e = end && !DATE_ONLY.test(end) ? new Date(end) : null;
  if (!e || isNaN(e.getTime()) || e.getTime() === s.getTime()) return `${a.h}:${a.m} ${a.dp}`;
  const b = clock(e);
  return a.dp === b.dp ? `${a.h}:${a.m} – ${b.h}:${b.m} ${a.dp}` : `${a.h}:${a.m} ${a.dp} – ${b.h}:${b.m} ${b.dp}`;
}

/** "Mon 14 Dec · 10:00 AM" in India time. Empty string for a missing or bad date. */
export function shortDayTime(iso: string): string {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) return "";
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(d);
  return `${day.replace(",", "")} · ${startTime(iso)}`;
}

/** "10:00 AM", or "All day". Empty string if there is no start. */
export function startTime(start: string): string {
  if (!start) return "";
  if (DATE_ONLY.test(start)) return "All day";
  const s = new Date(start);
  if (isNaN(s.getTime())) return start;
  const c = clock(s);
  return `${c.h}:${c.m} ${c.dp}`;
}

/** "30 min", "1 hr", "1 hr 30 min", "2 days". Empty when there's no sensible length (all-day, or a bad value). */
export function duration(start: string, end: string): string {
  if (!start || !end || DATE_ONLY.test(start) || DATE_ONLY.test(end)) return "";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!(ms > 0)) return "";
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} min`;
  if (minutes >= 24 * 60) return count(Math.round(minutes / (24 * 60)), "day");
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

/**
 * Marks which of today's events is happening "now" and which is "next" (the first one still to come).
 * All-day events are never marked. Returns one entry per event, in the same order.
 */
export function eventPhases(
  events: { start: string; end: string; all_day: boolean }[],
  now: Date = new Date()
): ("now" | "next" | "")[] {
  const t = now.getTime();
  let nextTaken = false;
  return events.map((e) => {
    if (e.all_day) return "";
    const start = new Date(e.start).getTime();
    const end = new Date(e.end).getTime();
    if (isNaN(start)) return "";
    if (t >= start && t < (isNaN(end) ? start : end)) return "now";
    if (start > t && !nextTaken) {
      nextTaken = true;
      return "next";
    }
    return "";
  });
}

/** "2026-12-15" -> "15 Dec". Anything that isn't a plain date is returned unchanged. */
export function shortDate(ymd: string): string {
  if (!DATE_ONLY.test(ymd)) return ymd;
  const d = new Date(`${ymd}T00:00:00Z`);
  if (isNaN(d.getTime())) return ymd;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

export function isOverdue(ymd: string, today: string): boolean {
  return DATE_ONLY.test(ymd) && ymd < today;
}

/** "today", "1 day", "5 days" */
export function waiting(days: number): string {
  if (days <= 0) return "today";
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** An amount that carries a side, as written in Tally's own books: "₹12,50,000 Dr". Zero has no side. */
export function drcr(m: { amount: number; side: "Dr" | "Cr" | null }): string {
  return m.side ? `${rupees(m.amount)} ${m.side}` : rupees(0);
}

/** Money for the dashboard: whole rupees in Indian grouping (₹12,34,567). A minus sign marks the unusual side. */
export function rupees(n: number): string {
  const whole = Math.round(Math.abs(n));
  return `${n < 0 && whole > 0 ? "\u2212" : ""}\u20B9${whole.toLocaleString("en-IN")}`;
}
