import { exchange, type Answer } from "@/lib/claude/oauth";
import { readCapped } from "@/lib/tally/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Where Claude swaps the owner's one-time code (or a refresh token) for a token that can read. */
export async function POST(req: Request): Promise<Response> {
  let a: Answer;
  try {
    if (!(req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")) throw new TypeError("not a form");
    const form = new URLSearchParams(Buffer.from(await readCapped(new Response(req.body), 20_000)).toString("utf8"));
    a = await exchange(form);
  } catch (e) {
    const theirs = e instanceof TypeError || (e instanceof Error && e.name === "TallyError");
    if (!theirs) console.error("[claude] Token request failed:", e instanceof Error ? e.message : "unknown error");
    a = theirs
      ? { status: 400, body: { error: "invalid_request" } }
      : { status: 503, body: { error: "temporarily_unavailable", error_description: "Try again in a minute." } };
  }
  return Response.json(a.body, { status: a.status, headers: { "Cache-Control": "no-store", Pragma: "no-cache" } });
}
