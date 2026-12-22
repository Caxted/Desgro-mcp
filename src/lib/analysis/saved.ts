import type Anthropic from "@anthropic-ai/sdk";
import { openSecret, sealSecret } from "@/lib/secrets";
import { getStore } from "@/lib/store";
import { writeBriefing, type Briefing } from "./briefing";
import { gatherForAnalysis, hasAnything, type Gathered } from "./gather";

/**
 * The last briefing is kept (sealed, like the other saved settings: it holds balances and email subjects), so
 * Today can show it without asking Claude again. That is the whole point: nothing is read or paid for until
 * the owner presses the button, and a page reload is free.
 */

const KEY = "analysis:last";
const COUNT_KEY = (day: string) => `analysis:count:${day}`;

/** Pressing the button again this soon just shows the saved briefing: it can't have changed, and a double-tap shouldn't cost twice. */
export const MIN_GAP_MS = 60_000;
/** A ceiling on presses in a day, so a stuck page or a script can't run up the bill. */
export const DAILY_LIMIT = 30;

export class AnalyzeRefusal extends Error {
  readonly code: "nothing_connected" | "daily_limit";
  constructor(code: "nothing_connected" | "daily_limit", message: string) {
    super(message);
    this.name = "AnalyzeRefusal";
    this.code = code;
  }
}

export async function loadBriefing(secret: string): Promise<Briefing | null> {
  const sealed = await getStore().get(KEY);
  const plain = sealed ? openSecret(sealed, secret) : null;
  if (!plain) return null;
  try {
    const b = JSON.parse(plain) as Briefing;
    return typeof b?.text === "string" && typeof b.at === "string" ? b : null;
  } catch {
    return null;
  }
}

export async function saveBriefing(b: Briefing, secret: string): Promise<void> {
  await getStore().set(KEY, sealSecret(JSON.stringify(b), secret));
}

export async function forgetBriefing(): Promise<void> {
  await getStore().del(KEY);
}

const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

/**
 * The button's work. Reuses the saved briefing when it is under a minute old; otherwise collects the snapshot,
 * asks Claude once, saves and returns the result. Throws AnalyzeRefusal for "nothing to analyze" and "too many
 * today"; whatever the Anthropic SDK throws passes through for the caller to put in plain words.
 */
export async function analyzeOnce(opts: {
  client: Pick<Anthropic, "messages">;
  model: string;
  secret: string;
  now?: Date;
  gather?: () => Promise<Gathered>;
}): Promise<{ briefing: Briefing; cached: boolean }> {
  const now = opts.now ?? new Date();

  const last = await loadBriefing(opts.secret);
  if (last && now.getTime() - new Date(last.at).getTime() < MIN_GAP_MS && now.getTime() >= new Date(last.at).getTime()) {
    return { briefing: last, cached: true };
  }

  const store = getStore();
  const day = dayOf(now);
  const used = Number((await store.get(COUNT_KEY(day))) ?? 0) || 0;
  if (used >= DAILY_LIMIT) {
    throw new AnalyzeRefusal("daily_limit", `That's ${DAILY_LIMIT} briefings today, which is the limit that keeps the cost in check. Try again tomorrow, or ask the assistant a question instead.`);
  }

  const gathered = await (opts.gather ?? gatherForAnalysis)();
  if (!hasAnything(gathered)) {
    throw new AnalyzeRefusal("nothing_connected", "There's nothing to analyze yet: neither Google nor Tally could be read. Open Setup and connect them first.");
  }

  // Counted before asking, so a request that fails half way still counts against the limit (it may have been billed).
  await store.set(COUNT_KEY(day), String(used + 1), 2 * 24 * 3600);
  const briefing = await writeBriefing({ client: opts.client, model: opts.model, gathered, now });
  await saveBriefing(briefing, opts.secret);
  return { briefing, cached: false };
}
