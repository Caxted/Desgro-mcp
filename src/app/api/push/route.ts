import { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/auth";
import { addDevice, cleanSubscription, publicKey, pushReady, removeDevice } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Whether this site can send notifications while the app is closed, and the key a browser needs to ask for them. */
export async function GET(req: NextRequest) {
  if (!sessionFromRequest(req)) return json({ error: "Not signed in" }, 401);
  try {
    return json(pushReady() ? { ready: true, key: await publicKey() } : { ready: false });
  } catch (e) {
    console.error("[push]", e instanceof Error ? e.message : "unknown error");
    return json({ ready: false });
  }
}

async function subscriptionIn(req: NextRequest) {
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return null;
  return cleanSubscription(await req.json().catch(() => null));
}

/** Turns notifications on for one browser, and sends the first one. */
export async function POST(req: NextRequest) {
  const session = sessionFromRequest(req);
  if (!session) return json({ message: "You've been signed out. Refresh the page to sign in again." }, 401);
  const subscription = await subscriptionIn(req);
  if (!subscription) return json({ message: "This browser's notifications aren't supported here. Try Chrome." }, 400);
  if (!pushReady()) return json({ message: "This site can't send notifications yet. See Setup." }, 503);
  try {
    await addDevice({ email: session.email, subscription });
    return json({ ok: true });
  } catch (e) {
    console.error("[push] Couldn't turn on:", e instanceof Error ? e.message : "unknown error");
    return json({ message: "Couldn't turn notifications on just now. Try again in a minute." }, 502);
  }
}

export async function DELETE(req: NextRequest) {
  if (!sessionFromRequest(req)) return json({ error: "Not signed in" }, 401);
  const subscription = await subscriptionIn(req);
  if (!subscription) return json({ error: "bad_request" }, 400);
  await removeDevice(subscription.endpoint);
  return json({ ok: true });
}
