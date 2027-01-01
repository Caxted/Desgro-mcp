// Stand-in for src/lib/google.ts: tests install fake Google APIs on globalThis.
import { SCOPE_GROUPS, groupStatus } from "../../src/lib/scopes.ts";

// `null` simulates a deployment where Google isn't connected yet, using the real error text from google.ts.
function pick(name, fake) {
  if (fake === null) {
    throw new Error(
      "Google is not connected yet. Open Setup and press \"Connect Google\"."
    );
  }
  if (!fake) throw new Error(`test forgot to install globalThis.${name}`);
  return fake;
}

export const gmailClient = () => pick("__fakeGmail", globalThis.__fakeGmail);
export const calendarClient = () => pick("__fakeCalendar", globalThis.__fakeCalendar);
export const sheetsClient = () => pick("__fakeSheets", globalThis.__fakeSheets);
export const driveClient = () => pick("__fakeDrive", globalThis.__fakeDrive);
export const meetClient = () => pick("__fakeMeet", globalThis.__fakeMeet);

/** Every permission granted, unless a test installs its own status on globalThis.__connectionStatus. */
export const ALL_GRANTED = { state: "connected", groups: groupStatus(SCOPE_GROUPS.flatMap((g) => g.scopes)) };

export async function getConnectionStatus() {
  return globalThis.__connectionStatus ?? ALL_GRANTED;
}

/** Dropping what was remembered: a test can put the fresh answer in globalThis.__freshStatus. */
export function forgetGoogleConnection() {
  if (globalThis.__freshStatus) globalThis.__connectionStatus = globalThis.__freshStatus;
}
