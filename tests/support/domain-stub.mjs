// Stand-in for src/lib/domain.ts (Google Sheets). Fixed fixtures, no network.
// Every change is recorded in globalThis.__domainWrites, so a test can prove that something did or did not happen.
const record = (name, args, result) => {
  (globalThis.__domainWrites ??= []).push({ name, args });
  return result;
};

export async function listFollowupsDue() {
  return [{ id: "f1", client_name: "Acme", note: "Send quote", due_date: "2026-12-14" }];
}
export async function listTasks() {
  if (globalThis.__trackerDown) throw new Error("The tracker sheet isn't set up");
  return [{ id: "t1", title: "Ship phase 1", status: "todo", priority: "high", due_date: "", client_name: "" }];
}
export async function listClients() {
  return [{ id: "c1", name: "Acme", status: "Active" }];
}
export async function addTask(input) {
  return record("addTask", input, "t2");
}
export async function completeTask(id) {
  return record("completeTask", { id });
}
export async function addClient(input) {
  return record("addClient", input, "c2");
}
export async function logFollowup(input) {
  return record("logFollowup", input, "f2");
}
export async function completeFollowup(id) {
  return record("completeFollowup", { id });
}
