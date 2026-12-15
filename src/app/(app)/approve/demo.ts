import type { Preview } from "@/lib/proposals";

/**
 * Made-up review pages for /approve?demo=1, so the screen can be looked at (and its design checked)
 * without a real proposal and without touching Google. Names match the dashboard's sample data.
 */

export const DEMO_KINDS = ["calendar", "delete", "sheet", "email"] as const;
export type DemoKind = (typeof DEMO_KINDS)[number];

export function demoKind(raw: string | string[] | undefined): DemoKind {
  return DEMO_KINDS.find((k) => k === raw) ?? "calendar";
}

const NOTE = "You asked me to move this to tomorrow morning and invite no one new.";

export function demoPreview(kind: DemoKind): Preview {
  switch (kind) {
    case "delete":
      return {
        area: "calendar",
        action: "delete",
        title: "Delete a calendar event",
        subject: "Team standup",
        summary: 'Delete "Team standup" (Tue 15 Dec, 10:00 – 10:30 AM).',
        confirmLabel: "Delete event",
        destructive: true,
        fields: [
          { label: "Title", before: "Team standup" },
          { label: "When", before: "Tue 15 Dec, 10:00 – 10:30 AM" },
          { label: "Guests", before: "3 guests" },
        ],
        blocks: [{ label: "Description", text: "Quick sync on the week.\nBring your blockers." }],
        warnings: ["This is a repeating event. Only this one is deleted, not the whole series.", "3 guests are on this event. They won't be emailed about the deletion."],
        note: "The standup is cancelled this week.",
      };

    case "sheet":
      return {
        area: "tracker",
        action: "update",
        title: "Change cells in a spreadsheet",
        subject: 'Tasks!C2:D4 in "DesGro Daily Tracker"',
        summary: 'Change 3 cells in Tasks!C2:D4 of "DesGro Daily Tracker".',
        confirmLabel: "Approve change",
        destructive: false,
        fields: [],
        blocks: [],
        grid: {
          corner: "Row",
          columns: ["C", "D"],
          hiddenRows: 0,
          hiddenColumns: 0,
          rows: [
            {
              label: "2",
              cells: [
                { text: "high", was: "medium", status: "changed" },
                { text: "2026-12-16", status: "same" },
              ],
            },
            {
              label: "3",
              cells: [
                { text: "medium", status: "same" },
                { text: "2026-12-18", was: "2026-12-17", status: "changed" },
              ],
            },
            {
              label: "4",
              cells: [
                { text: "low", status: "same" },
                { text: "2026-12-20", was: "", status: "changed" },
              ],
            },
          ],
        },
        warnings: ['1 cell starts with "=" and will be saved as plain text, not calculated.'],
        note: "Brightside moved their deadline, so I bumped the priority and the dates.",
      };

    case "email":
      return {
        area: "drafts",
        action: "draft",
        title: "Save an email draft",
        subject: "Re: Revised quote",
        summary: 'Save a draft to Brightside Team with the subject "Re: Revised quote".',
        confirmLabel: "Save draft",
        destructive: false,
        fields: [
          { label: "To", after: "Brightside Team <hello@brightside.example>" },
          { label: "Subject", after: "Re: Revised quote" },
          { label: "In reply to", after: 'Brightside Team: "Revised quote"' },
        ],
        blocks: [
          {
            label: "Message",
            text: "Hi team,\n\nThanks for the quick turnaround. I've attached the revised quote with the extra reel included.\n\nCould you confirm by Friday so we can lock the shoot date?\n\nThanks,\nDesGro",
          },
        ],
        warnings: [],
        note: "A short, friendly reply that asks for a Friday decision.",
      };

    default:
      return {
        area: "calendar",
        action: "update",
        title: "Change a calendar event",
        subject: "Campaign review with Brightside",
        summary: 'Change the time and the location of "Campaign review with Brightside".',
        confirmLabel: "Approve change",
        destructive: false,
        fields: [
          { label: "When", before: "Tue 15 Dec, 3:00 – 4:00 PM", after: "Wed 16 Dec, 11:00 AM – 12:00 PM" },
          { label: "Location", before: "", after: "Studio, 2nd floor" },
        ],
        blocks: [],
        warnings: ["2 guests are on this event. They won't be emailed about the change."],
        note: NOTE,
      };
  }
}
