import { NextRequest } from "next/server";
import { sessionFromRequest, sessionSecret } from "@/lib/auth";
import { confirmCall } from "@/lib/chat/confirm";
import { openToolbox } from "@/lib/chat/toolbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** The owner pressed Confirm on one of the assistant's cards. */
export async function POST(req: NextRequest) {
  if (!sessionFromRequest(req)) return json({ ok: false, message: "Please sign in again." }, 401);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ ok: false, message: "That request wasn't understood." }, 400);
  }

  let token: unknown;
  try {
    token = ((await req.json()) as { token?: unknown }).token;
  } catch {
    return json({ ok: false, message: "That request wasn't understood." }, 400);
  }

  const toolbox = await openToolbox();
  try {
    const result = await confirmCall(token, { secret: sessionSecret(), toolbox });
    return result.ok ? json({ ok: true, message: result.message }, 200) : json({ ok: false, message: result.message }, result.status);
  } finally {
    await toolbox.close();
  }
}
