import { NextRequest } from "next/server";
import { sessionFromRequest, sessionSecret } from "@/lib/auth";
import { readFiles } from "@/lib/chat/attach";
import { confirmCall } from "@/lib/chat/confirm";
import { openToolbox } from "@/lib/chat/toolbox";
import { buildServer } from "@/lib/mcp-server";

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
  let attached: Map<string, Buffer>;
  try {
    const body = (await req.json()) as { token?: unknown; pdfs?: unknown };
    token = body.token;
    attached = readFiles(body.pdfs);
  } catch {
    return json({ ok: false, message: "That request wasn't understood." }, 400);
  }

  const toolbox = await openToolbox(buildServer({ chat: true, attached }));
  try {
    const result = await confirmCall(token, { secret: sessionSecret(), toolbox, attached });
    return result.ok
      ? json({ ok: true, message: result.message, ...(result.share ? { share: result.share } : {}) }, 200)
      : json({ ok: false, message: result.message }, result.status);
  } finally {
    await toolbox.close();
  }
}
