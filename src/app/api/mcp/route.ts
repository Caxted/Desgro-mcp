import { NextRequest } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer } from "@/lib/mcp-server";
import { checkMcpToken } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The connection key is made in Setup (only a fingerprint of it is kept); the MCP_API_KEY variable still works
 * until one is made. It unlocks the owner's calendar, inbox and sheet, so every outcome except "ok" keeps the caller out.
 */
async function checkAuth(req: NextRequest): Promise<Response | null> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  switch (await checkMcpToken(token)) {
    case "ok":
      return null;
    case "off":
      return Response.json(
        { error: "Connecting other apps isn't switched on. The site owner creates a connection key in Setup." },
        { status: 503 }
      );
    case "error":
      return Response.json({ error: "Couldn't check the key just now. Try again in a minute." }, { status: 503 });
    default:
      return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
}

// Stateless mode: a fresh server + transport per request. All real state
// (clients/tasks/follow-ups/events) lives in Google Sheets/Calendar, so the
// MCP server itself is just a router with nothing to remember between calls.
async function handle(req: NextRequest): Promise<Response> {
  const unauthorized = await checkAuth(req);
  if (unauthorized) return unauthorized;

  const server = buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
