import { NextRequest } from "next/server";
import { PROVIDER_INFO } from "@/lib/ai/providers";
import { sessionFromRequest, sessionSecret } from "@/lib/auth";
import { openAssistant, type Assistant } from "@/lib/chat/config";
import { cleanHistory } from "@/lib/chat/history";
import { isReplyLanguage } from "@/lib/chat/reply-language";
import { runChat, type ChatEvent } from "@/lib/chat/run";
import { openToolbox } from "@/lib/chat/toolbox";
import { plainAssistantError, errorForLog } from "@/lib/chat/errors";
import { cleanPdfs } from "@/lib/chat/attach";
import { buildServer } from "@/lib/mcp-server";
import type { MadeFile } from "@/lib/pdf/tool";
import { isLanguage } from "@/lib/sarvam/languages";
import { isVoice } from "@/lib/sarvam/voices";
import { getProvider } from "@/lib/settings";
import { cleanWorkbook } from "@/lib/workbook/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The longest a single answer may take. 60 seconds is allowed on every Vercel plan.
export const maxDuration = 60;

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * One question to the assistant. The answer streams back as lines of JSON (see ChatEvent in lib/chat/run.ts),
 * so the page can show it as it is written.
 */
export async function POST(req: NextRequest) {
  // Only the signed-in owner. The assistant can read their inbox, so this is not optional.
  if (!sessionFromRequest(req)) return json({ error: "signin", message: "Please sign in again." }, 401);
  // A web page on another site can't send a JSON body with the owner's cookie, so this also closes that door.
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return json({ error: "bad_request", message: "That request wasn't understood." }, 400);
  }

  const secret = sessionSecret();
  let assistant: Assistant | null = null;
  try {
    assistant = await openAssistant();
  } catch (e) {
    console.error("[assistant] Couldn't read the assistant key:", errorForLog(e));
    return json({ error: "storage", message: "Nila couldn't load its settings just now. Try again in a minute." }, 503);
  }
  if (!secret || !assistant) {
    const { company } = PROVIDER_INFO[await getProvider()];
    return json({ error: "not_configured", message: `Nila needs your ${company} key. Open Setup and add it in step 4.` }, 503);
  }
  const { client, model } = assistant;

  let body: { messages?: unknown; language?: unknown; reply?: unknown; voice?: unknown; workbook?: unknown; pdfs?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    /* handled below as "nothing to answer" */
  }
  const history = cleanHistory(body.messages);
  if (!history) return json({ error: "bad_request", message: "Type a question first." }, 400);

  const workbook = body.workbook == null ? null : cleanWorkbook(body.workbook);
  if (body.workbook != null && !workbook) return json({ error: "bad_request", message: "That Excel file couldn't be read. Close it and open it again." }, 400);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          /* the page was closed: nobody is listening any more */
        }
      };
      const files: MadeFile[] = [];
      let toolbox: Awaited<ReturnType<typeof openToolbox>> | null = null;
      try {
        toolbox = await openToolbox(buildServer({ chat: true, files, workbook }));
        await runChat({
          client,
          model,
          toolbox,
          history,
          files,
          pdfs: cleanPdfs(body.pdfs),
          secret,
          context: {
            language: isLanguage(body.language) ? body.language : undefined,
            reply: isReplyLanguage(body.reply) ? body.reply : undefined,
            voice: isVoice(body.voice) ? body.voice : undefined,
            fileName: workbook?.name,
          },
          emit: send,
          signal: req.signal,
        });
      } catch (e) {
        console.error("[assistant]", errorForLog(e));
        send({ type: "error", message: plainAssistantError(e) });
      } finally {
        await toolbox?.close();
        send({ type: "done" });
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no", // don't let a proxy hold the answer back until it is finished
    },
  });
}
