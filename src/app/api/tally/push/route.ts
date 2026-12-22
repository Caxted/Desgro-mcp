import type { NextRequest } from "next/server";
import { checkPushToken, notePushProblem } from "@/lib/settings";
import { readCapped } from "@/lib/tally/client";
import { TallyError } from "@/lib/tally/errors";
import { MAX_PUSH_BYTES, readPush, savePush } from "@/lib/tally/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Tally decides whether a post worked from <STATUS>: 1 is yes, anything else is no. */
const answer = (httpStatus: number, message: string) =>
  new Response(
    `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>${httpStatus === 200 ? 1 : 0}</STATUS></HEADER><BODY><DATA><MESSAGE>${message}</MESSAGE></DATA></BODY></ENVELOPE>`,
    { status: httpStatus, headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store" } }
  );

/**
 * Where the add-on inside Tally delivers one company's figures. The key is checked before a byte of the body is read.
 * It only takes things in: no answer from here ever contains any of the accounts.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const header = req.headers.get("authorization") ?? "";
  const token = /^Bearer /i.test(header) ? header.slice(7).trim() : "";
  switch (await checkPushToken(token)) {
    case "ok":
      break;
    case "off":
      return answer(503, "Receiving from Tally is not switched on");
    case "error":
      return answer(503, "The key could not be checked. Try again in a minute");
    default:
      return answer(401, "Wrong key");
  }

  try {
    const bytes = await readCapped(new Response(req.body, { headers: { "content-length": req.headers.get("content-length") ?? "" } }), MAX_PUSH_BYTES);
    await savePush(readPush(bytes));
    return answer(200, "Received");
  } catch (e) {
    if (e instanceof TallyError) {
      const reason = e.code === "too_big" ? "The data was too large for this site to take in one go." : e.message;
      console.warn("[tally] A delivery was turned away:", e.code);
      await notePushProblem(reason);
      return answer(e.code === "too_big" ? 413 : 422, "The data was not accepted. The reason is on the Setup page");
    }
    console.error("[tally] Couldn't keep a delivery:", e instanceof Error ? e.message : "unknown error");
    await notePushProblem("The figures arrived but couldn't be saved. If this keeps happening, tell whoever set up this site.");
    return answer(500, "The data could not be saved. Try again later");
  }
}
