/**
 * Ties the three kinds of edit (calendar, sheets, email drafts) to one routine, so the same code path
 * serves the review page and the approval. One look at the live data, then either show it or apply it.
 */
import { calendarDelete, calendarUpdate } from "@/lib/edits/calendar-edits";
import { emailDraft } from "@/lib/edits/gmail-drafts";
import { sheetAppend, sheetClear, sheetUpdate } from "@/lib/edits/sheet-edits";
import type { Handler, Prepared } from "@/lib/edits/types";
import type { ProposalKind, ProposalPayload } from "@/lib/proposals";
import type { ProblemArea } from "@/lib/problems";

async function drive<P extends ProposalPayload, L>(handler: Handler<P, L>, payload: P): Promise<Prepared> {
  const live = await handler.read(payload);
  const baseline = handler.baseline(live);
  const expected = (payload as { baseline?: string }).baseline;
  return {
    baseline,
    stale: expected && expected !== baseline ? handler.staleMessage : null,
    preview: handler.preview(payload, live),
    write: () => handler.write(payload, live),
  };
}

/** Looks at the real, current data for this proposal. Never writes: `write()` does that, and only the approve step calls it. */
export function prepare(payload: ProposalPayload): Promise<Prepared> {
  switch (payload.kind) {
    case "calendar_update":
      return drive(calendarUpdate, payload);
    case "calendar_delete":
      return drive(calendarDelete, payload);
    case "sheet_update":
      return drive(sheetUpdate, payload);
    case "sheet_append":
      return drive(sheetAppend, payload);
    case "sheet_clear":
      return drive(sheetClear, payload);
    case "email_draft":
      return drive(emailDraft, payload);
  }
}

/** Which Google service a kind of change touches, used to word problems in plain language. */
export function areaOf(kind: ProposalKind): ProblemArea {
  if (kind.startsWith("calendar")) return "calendar";
  if (kind.startsWith("sheet")) return "tracker";
  return "drafts";
}
