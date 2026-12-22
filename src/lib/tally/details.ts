import { describe, round2, type Money } from "./amounts";
import { inGroup, type Books } from "./books";
import { CATEGORY_LABELS, classify, type CategoryKey, type CategoryWords } from "./categories";

/**
 * The detail views: fixed assets, stock, and sales and purchases. They are worked out from the same lists the
 * profit and loss uses, so their totals agree with it. Amounts are on their usual side (a positive number is
 * the normal case); balances that carry a side are written as amount + Dr/Cr.
 */

const clean = (n: number): number => round2(n) + 0; // turns -0 into 0
const byBiggest = <T extends { amount: number }>(a: T, b: T) => Math.abs(b.amount) - Math.abs(a.amount);

// ---------- fixed assets ----------

export type FixedAssetsView = {
  company: string;
  as_on: string;
  total: Money;
  ledger_count: number;
  groups: { group: string; total: Money; ledgers: { name: string; balance: Money }[]; more_ledgers: number }[];
  notes: string[];
  warnings: string[];
};

/** Everything under Tally's "Fixed Assets" group (land, buildings, machinery, vehicles, furniture...) with its book balance. */
export function fixedAssets(books: Books): FixedAssetsView {
  const rows = books.ledgers.filter((l) => l.credit !== 0 && inGroup(l, "Fixed Assets"));
  const byGroup = new Map<string, typeof rows>();
  for (const l of rows) byGroup.set(l.group || "(no group)", [...(byGroup.get(l.group || "(no group)") ?? []), l]);

  const groups = [...byGroup.entries()]
    .map(([group, list]) => {
      const sorted = [...list].sort((a, b) => Math.abs(b.credit) - Math.abs(a.credit));
      return {
        group,
        net: round2(list.reduce((a, l) => a + l.credit, 0)),
        ledgers: sorted.slice(0, 15).map((l) => ({ name: l.name, balance: describe(l.credit) })),
        more_ledgers: Math.max(0, sorted.length - 15),
      };
    })
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
    .map((g) => ({ group: g.group, total: describe(g.net), ledgers: g.ledgers, more_ledgers: g.more_ledgers }));

  return {
    company: books.company,
    as_on: books.asOn,
    total: describe(round2(rows.reduce((a, l) => a + l.credit, 0))),
    ledger_count: rows.length,
    groups,
    notes: ["Book values as Tally holds them (cost less depreciation already booked), not a market value."],
    warnings: books.warnings,
  };
}

// ---------- stock ----------

export type StockCategory = {
  key: CategoryKey | "other";
  label: string;
  items: number;
  opening_value: number;
  closing_value: number;
  top_items: { name: string; group: string; value: number; quantity: number | null; unit: string }[];
};

export type StockView = {
  company: string;
  as_on: string;
  available: boolean;
  reason?: string;
  opening_value: number;
  closing_value: number;
  item_count: number;
  categories: StockCategory[];
  stock_groups: { group: string; items: number; value: number }[];
  notes: string[];
  warnings: string[];
};

const KEY_ORDER: (CategoryKey | "other")[] = ["vehicle", "spare", "service", "other"];

/** Stock value at `asOn`, sorted into vehicles, spare parts and so on by the names of its stock groups (then the item's own name). */
export function stockView(books: Books, words: CategoryWords): StockView {
  const base = { company: books.company, as_on: books.asOn, warnings: books.warnings };
  if (!books.stock) {
    return {
      ...base,
      available: false,
      reason: "Tally's stock couldn't be read for this company, or it doesn't keep stock.",
      opening_value: 0,
      closing_value: 0,
      item_count: 0,
      categories: [],
      stock_groups: [],
      notes: [],
    };
  }

  const items = books.stock.items;
  const buckets = new Map<CategoryKey | "other", typeof items>();
  for (const i of items) {
    const key = classify([...i.chain, i.name], words);
    buckets.set(key, [...(buckets.get(key) ?? []), i]);
  }

  const categories: StockCategory[] = KEY_ORDER.filter((k) => k === "vehicle" || k === "spare" || buckets.has(k)).map((key) => {
    const list = buckets.get(key) ?? [];
    return {
      key,
      label: CATEGORY_LABELS[key],
      items: list.length,
      opening_value: clean(list.reduce((a, i) => a + i.opening, 0)),
      closing_value: clean(list.reduce((a, i) => a + i.closing, 0)),
      top_items: [...list]
        .sort((a, b) => b.closing - a.closing)
        .slice(0, 10)
        .map((i) => ({ name: i.name, group: i.group, value: clean(i.closing), quantity: i.quantity, unit: i.unit })),
    };
  });

  const groupTotals = new Map<string, { items: number; value: number }>();
  for (const i of items) {
    const g = i.group || "(no group)";
    const cur = groupTotals.get(g) ?? { items: 0, value: 0 };
    groupTotals.set(g, { items: cur.items + 1, value: cur.value + i.closing });
  }

  const otherValue = categories.find((c) => c.key === "other")?.closing_value ?? 0;
  const notes = ["Values are Tally's own stock valuation (closing value of each item) as on the date."];
  if (otherValue > 0) {
    notes.push(`Some stock matched none of the words for vehicles, spare parts or service and is shown as "${CATEGORY_LABELS.other}". Change the words in Setup if it should be sorted.`);
  }

  return {
    ...base,
    available: true,
    opening_value: books.stock.opening,
    closing_value: books.stock.closing,
    item_count: items.length,
    categories,
    stock_groups: [...groupTotals.entries()]
      .map(([group, g]) => ({ group, items: g.items, value: clean(g.value) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 15),
    notes,
  };
}

// ---------- sales and purchases ----------

export type SalesPurchasesView = {
  company: string;
  period: { from: string; to: string };
  categories: {
    key: CategoryKey | "other";
    label: string;
    sales: number;
    purchases: number;
    sales_ledgers: { name: string; amount: number }[];
    purchase_ledgers: { name: string; amount: number }[];
  }[];
  totals: { sales: number; purchases: number };
  notes: string[];
  warnings: string[];
};

/**
 * Sales and purchases for the financial year so far, split into vehicles, spare parts and service by the names of
 * the sales and purchase ledgers. The totals are the same ones the profit and loss shows.
 */
export function salesAndPurchases(books: Books, words: CategoryWords): SalesPurchasesView {
  const side = (group: string, direction: 1 | -1) =>
    books.ledgers
      .filter((l) => l.credit !== 0 && inGroup(l, group))
      .map((l) => ({ name: l.name, amount: clean(l.credit * direction), key: classify([l.name, ...l.chain], words) }));
  const sales = side("Sales Accounts", 1);
  const purchases = side("Purchase Accounts", -1);

  const categories = KEY_ORDER.map((key) => {
    const s = sales.filter((l) => l.key === key).sort(byBiggest);
    const p = purchases.filter((l) => l.key === key).sort(byBiggest);
    return {
      key,
      label: CATEGORY_LABELS[key],
      sales: clean(s.reduce((a, l) => a + l.amount, 0)),
      purchases: clean(p.reduce((a, l) => a + l.amount, 0)),
      sales_ledgers: s.slice(0, 10).map(({ name, amount }) => ({ name, amount })),
      purchase_ledgers: p.slice(0, 10).map(({ name, amount }) => ({ name, amount })),
    };
  }).filter((c) => c.key !== "other" || c.sales !== 0 || c.purchases !== 0);

  const notes = [
    "Sorted by the names of the sales and purchase ledgers. Income booked under Direct Incomes or Indirect Incomes (some businesses book service income there) is not counted as sales here; the profit and loss shows it.",
  ];
  if (categories.some((c) => c.key === "other")) {
    notes.push(`Some ledgers matched none of the words for vehicles, spare parts or service and are shown as "${CATEGORY_LABELS.other}". Change the words in Setup if they should be sorted.`);
  }

  return {
    company: books.company,
    period: { from: books.fyStart, to: books.asOn },
    categories,
    totals: { sales: clean(sales.reduce((a, l) => a + l.amount, 0)), purchases: clean(purchases.reduce((a, l) => a + l.amount, 0)) },
    notes,
    warnings: books.warnings,
  };
}
