/**
 * Money, read the way Tally writes it. Everything inside this app is "credit-positive": a credit balance is a
 * positive number and a debit balance a negative one. That is the one place the sign convention lives; anything
 * shown to a person goes through describe(), which turns a number into an amount and an explicit Dr or Cr.
 */

export type Side = "Dr" | "Cr";
export type Money = { amount: number; side: Side | null };

export const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Reads one amount from Tally. Handles "-1234.50", "1,23,456.00", "(500)", and the "1234.50 Dr" / "500 Cr" form.
 * When the text says Dr or Cr, that wins. Otherwise the sign decides, using the connection's setting.
 * Returns null for something that isn't a number at all, so one odd value can be counted and reported
 * instead of quietly becoming zero.
 */
export function creditPositive(raw: string, debitIsNegative: boolean): number | null {
  let s = raw.trim();
  if (s === "") return 0;

  let explicit: Side | null = null;
  const tail = /\s*\b(Dr|Cr)\b\.?$/i.exec(s);
  if (tail) {
    explicit = tail[1].toLowerCase() === "dr" ? "Dr" : "Cr";
    s = s.slice(0, tail.index).trim();
  }

  const negative = /^\(.*\)$/.test(s) || /^[-\u2212]/.test(s) || /-$/.test(s);
  const digits = s.replace(/[^0-9.]/g, "");
  if (digits === "" || (digits.match(/\./g) ?? []).length > 1) return null;
  const magnitude = Number(digits);
  if (!Number.isFinite(magnitude)) return null;

  if (explicit) return round2(explicit === "Cr" ? magnitude : -magnitude);
  const signed = negative ? -magnitude : magnitude;
  return round2(debitIsNegative ? signed : -signed);
}

/** A credit-positive number as an amount with its side, for people. */
export function describe(creditPositiveValue: number): Money {
  const v = round2(creditPositiveValue);
  if (v === 0) return { amount: 0, side: null };
  return { amount: Math.abs(v), side: v < 0 ? "Dr" : "Cr" };
}

/** A magnitude only, for values Tally gives without a side (stock valuation). */
export function magnitude(raw: string): number | null {
  const v = creditPositive(raw, true);
  return v === null ? null : Math.abs(v);
}
