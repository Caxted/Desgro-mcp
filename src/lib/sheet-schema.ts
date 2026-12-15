// The tracker's shape: three tabs in one Google Sheet. Keep this as the
// single source of truth for column order — every reader/writer uses it.

export const TABS = {
  Clients: [
    "id",
    "name",
    "company",
    "status", // Lead | Active | Paused | Lost
    "contact", // phone / email / whatsapp
    "notes",
    "created_at",
  ],
  Tasks: [
    "id",
    "client_id", // blank if not tied to a client
    "title",
    "status", // todo | doing | done
    "priority", // low | medium | high
    "due_date", // YYYY-MM-DD, blank if none
    "created_at",
    "completed_at",
  ],
  Followups: [
    "id",
    "client_id",
    "note",
    "due_date", // YYYY-MM-DD
    "done", // TRUE | FALSE
    "created_at",
    "completed_at",
  ],
} as const;

export type TabName = keyof typeof TABS;
