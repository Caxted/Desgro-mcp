/**
 * Reading a saved briefing back, and saying when it was made. Pure text and dates, no server code, so the
 * browser can use it too.
 */

// ---------- reading the text back ----------

export type BriefingSection = { title: string; lines: { bullet: boolean; text: string }[] };

/** Splits the briefing into headed sections. Forgiving: a reply that ignored the format still shows as plain lines. */
export function parseBriefing(text: string): BriefingSection[] {
  const sections: BriefingSection[] = [];
  let current: BriefingSection | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\*\*|__|`/g, "").trim();
    if (!line) continue;
    const heading = /^#{1,6}\s*(.+)$/.exec(line);
    if (heading) {
      current = { title: heading[1].trim().slice(0, 60), lines: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { title: "", lines: [] };
      sections.push(current);
    }
    const bullet = /^[-•*]\s+/.test(line);
    current.lines.push({ bullet, text: line.replace(/^[-•*]\s+/, "").slice(0, 600) });
  }
  return sections.filter((s) => s.lines.length > 0).slice(0, 8);
}

// ---------- when ----------

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

/** "today at 9:02 AM", "yesterday at 6:10 PM" or "22 Dec at 9:02 AM", in India time. */
export function whenLabel(atIso: string, now: Date = new Date()): string {
  const at = new Date(atIso);
  if (isNaN(at.getTime())) return "";
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(at).replace(/\s?([ap])m/i, (_m, p: string) => ` ${p.toUpperCase()}M`);
  const day = ymd(at);
  if (day === ymd(now)) return `today at ${time}`;
  if (day === ymd(new Date(now.getTime() - 24 * 3600_000))) return `yesterday at ${time}`;
  const d = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(at);
  return `${d} at ${time}`;
}

/** Older than this and the card says so, because the numbers and emails in it have moved on. */
export const STALE_AFTER_HOURS = 12;
export const isStale = (atIso: string, now: Date = new Date()): boolean => now.getTime() - new Date(atIso).getTime() > STALE_AFTER_HOURS * 3600_000;
