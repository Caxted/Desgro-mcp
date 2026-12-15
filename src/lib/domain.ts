import { appendRow, findById, newId, nowStr, readTab, Row, updateRow } from "@/lib/sheets-repo";
import { todayIST } from "@/lib/dates";

// ---------- Clients ----------

export async function listClients(status?: string) {
  const rows = await readTab("Clients");
  return status ? rows.filter((r) => r.status.toLowerCase() === status.toLowerCase()) : rows;
}

export async function addClient(input: {
  name: string;
  company?: string;
  status?: string;
  contact?: string;
  notes?: string;
}) {
  const id = newId();
  await appendRow("Clients", {
    id,
    name: input.name,
    company: input.company ?? "",
    status: input.status ?? "Active",
    contact: input.contact ?? "",
    notes: input.notes ?? "",
    created_at: nowStr(),
  });
  return id;
}

/** Resolves a client by exact id, or by case-insensitive name match. */
export async function resolveClient(idOrName: string): Promise<Row | undefined> {
  const byId = await findById("Clients", idOrName);
  if (byId) return byId;
  const rows = await readTab("Clients");
  const lower = idOrName.trim().toLowerCase();
  return (
    rows.find((r) => r.name.toLowerCase() === lower) ??
    rows.find((r) => r.name.toLowerCase().includes(lower))
  );
}

// ---------- Tasks ----------

export async function listTasks(filter: { status?: string; client?: string } = {}) {
  let rows = await readTab("Tasks");
  if (filter.status && filter.status !== "all") {
    rows = rows.filter((r) => r.status === filter.status);
  }
  if (filter.client) {
    const client = await resolveClient(filter.client);
    if (!client) return [];
    rows = rows.filter((r) => r.client_id === client.id);
  }
  return attachClientNames(rows);
}

export async function addTask(input: {
  title: string;
  client?: string;
  due_date?: string;
  priority?: string;
}) {
  let clientId = "";
  if (input.client) {
    const client = await resolveClient(input.client);
    if (!client) {
      throw new Error(
        `No client matching "${input.client}". Add them first with add_client, or omit the client.`
      );
    }
    clientId = client.id;
  }
  const id = newId();
  await appendRow("Tasks", {
    id,
    client_id: clientId,
    title: input.title,
    status: "todo",
    priority: input.priority ?? "medium",
    due_date: input.due_date ?? "",
    created_at: nowStr(),
    completed_at: "",
  });
  return id;
}

export async function completeTask(id: string) {
  const row = await findById("Tasks", id);
  if (!row) throw new Error(`No task with id ${id}`);
  const { _row, ...rest } = row;
  await updateRow("Tasks", _row, { ...rest, status: "done", completed_at: nowStr() });
}

// ---------- Follow-ups ----------

export async function listFollowupsDue(withinDays = 3) {
  const rows = await readTab("Followups");
  const boundary = withinDays >= 0 ? addDaysBoundary(withinDays) : null;
  const due = rows.filter((r) => {
    if (r.done.toUpperCase() === "TRUE") return false;
    if (!boundary) return true;
    return !r.due_date || r.due_date <= boundary;
  });
  return attachClientNames(due);
}

function addDaysBoundary(days: number) {
  const today = todayIST();
  const d = new Date(today + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function logFollowup(input: { client: string; note: string; due_date?: string }) {
  const client = await resolveClient(input.client);
  if (!client) {
    throw new Error(`No client matching "${input.client}". Add them first with add_client.`);
  }
  const id = newId();
  await appendRow("Followups", {
    id,
    client_id: client.id,
    note: input.note,
    due_date: input.due_date ?? "",
    done: "FALSE",
    created_at: nowStr(),
    completed_at: "",
  });
  return id;
}

export async function completeFollowup(id: string) {
  const row = await findById("Followups", id);
  if (!row) throw new Error(`No follow-up with id ${id}`);
  const { _row, ...rest } = row;
  await updateRow("Followups", _row, { ...rest, done: "TRUE", completed_at: nowStr() });
}

// ---------- shared ----------

export type RowWithClient = Row & { client_name: string };

async function attachClientNames(rows: Row[]): Promise<RowWithClient[]> {
  const clients = await readTab("Clients");
  const byId = new Map(clients.map((c) => [c.id, c.name]));
  return rows.map(
    (r) =>
      ({ ...r, client_name: r.client_id ? byId.get(r.client_id) ?? "" : "" }) as RowWithClient
  );
}
