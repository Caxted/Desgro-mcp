/**
 * Sorting stock, sales and purchases into the groups a motor business thinks in: vehicles, spare parts and
 * service. Tally has no such split of its own: it only knows the names the business gave its stock groups and
 * its sales and purchase ledgers ("Vehicle Sales", "Spare Parts Purchase"...). So the split is made from
 * those names, using words the owner can change in Setup. Anything that matches no word goes to "other" and is
 * still shown, so the parts always add up to the same total Tally has.
 */

export type CategoryKey = "vehicle" | "spare" | "service";
export type CategoryWords = Record<CategoryKey, string[]>;

export const CATEGORY_LABELS: Record<CategoryKey | "other", string> = {
  vehicle: "Vehicles",
  spare: "Spare parts",
  service: "Service",
  other: "Other (not matched)",
};

/** The order matters: "Vehicle Service" is service and "Vehicle Spares" is spares, so those are looked for first. */
export const CATEGORY_ORDER: CategoryKey[] = ["service", "spare", "vehicle"];

export const DEFAULT_WORDS: CategoryWords = {
  service: ["service", "servicing", "labour", "labor", "workshop", "repair"],
  spare: ["spare", "parts", "accessories", "accessory", "lubricant", "tyre", "tire", "battery", "batteries"],
  vehicle: ["vehicle", "car", "bike", "scooter", "motorcycle", "automobile", "wheeler", "suv", "truck"],
};

const tokens = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Does the text contain the word? Whole words ("car" is in "Car Sales" but not in "Cargo" or "Card"), a plural
 * ("spares"), or, for longer words, the start of a word ("accessor" would match "Accessories"). A phrase with a
 * space ("two wheeler") is looked for as written.
 */
export function hasWord(text: string, word: string): boolean {
  const w = word.trim().toLowerCase();
  if (!w) return false;
  if (w.includes(" ")) return text.toLowerCase().includes(w);
  return tokens(text).some((t) => t === w || t === `${w}s` || t === `${w}es` || (w.length >= 5 && t.startsWith(w)));
}

/**
 * The first of the names, tried in the order given, that says which category it is. The caller decides who speaks first:
 * for stock the group comes before the item (a group is a deliberate choice, an item name is just a model name), for
 * ledgers the ledger's own name comes before its group's.
 */
export function classify(names: string[], words: CategoryWords): CategoryKey | "other" {
  for (const name of names) {
    for (const key of CATEGORY_ORDER) {
      if (words[key].some((w) => hasWord(name, w))) return key;
    }
  }
  return "other";
}

/** What was typed in Setup (a list, or one comma-separated line) as clean lists of words. Empty or missing falls back to the defaults. */
export function cleanWords(input: unknown): CategoryWords {
  const out: CategoryWords = { vehicle: [...DEFAULT_WORDS.vehicle], spare: [...DEFAULT_WORDS.spare], service: [...DEFAULT_WORDS.service] };
  if (!input || typeof input !== "object") return out;
  for (const key of Object.keys(out) as CategoryKey[]) {
    const raw = (input as Record<string, unknown>)[key];
    const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : null;
    if (!list) continue;
    const words = [...new Set(list.filter((w): w is string => typeof w === "string").map((w) => w.trim().slice(0, 40)).filter(Boolean))].slice(0, 30);
    if (words.length > 0) out[key] = words;
  }
  return out;
}
