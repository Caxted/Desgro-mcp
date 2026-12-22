const TZ = "Asia/Kolkata";

/** Today's date as YYYY-MM-DD, in Asia/Kolkata regardless of server TZ. */
export function todayIST(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function addDaysStr(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isOnOrBefore(dateStr: string, boundary: string): boolean {
  return !!dateStr && dateStr <= boundary;
}

export const TIMEZONE = TZ;

/** A date some days later (or earlier), worked out in UTC so the server's own time zone can't shift it. */
export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
