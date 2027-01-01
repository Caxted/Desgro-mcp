/** The clients' names from the tracker, so voice input can spell them. Server only. */
import { listClients } from "@/lib/domain";

const KEEP_MS = 10 * 60_000;
/** A slow or missing tracker must not hold up the words. */
const WAIT_MS = 1500;

let kept: { at: number; names: Promise<string[]> } | null = null;

export function clientNames(now = Date.now()): Promise<string[]> {
  if (!kept || now - kept.at > KEEP_MS) {
    // The parts of a long question arrive together, so they share one look at the sheet.
    kept = {
      at: now,
      names: listClients()
        .then((rows) => rows.flatMap((r) => [r.name, r.company]).filter(Boolean))
        .catch(() => []),
    };
  }
  const { names } = kept;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), WAIT_MS);
    void names.then((list) => {
      clearTimeout(timer);
      resolve(list);
    });
  });
}

/** For tests: look at the sheet again next time. */
export const forgetClientNames = () => {
  kept = null;
};
