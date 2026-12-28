import { register } from "@/lib/claude/oauth";
import { readCapped } from "@/lib/tally/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Claude introduces itself here before the owner is asked anything. Gives no access and stores nothing. */
export async function POST(req: Request): Promise<Response> {
  let body: unknown = null;
  try {
    body = JSON.parse(Buffer.from(await readCapped(new Response(req.body), 20_000)).toString("utf8"));
  } catch {
    /* refused below */
  }
  const a = register(body);
  return Response.json(a.body, { status: a.status, headers: { "Cache-Control": "no-store" } });
}
