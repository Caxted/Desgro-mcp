import { NextRequest } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer } from "@/lib/mcp-server";
import { safeEqual } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function checkAuth(req: NextRequest): Response | null {
  const expected = process.env.MCP_API_KEY;
  if (!expected) {
    return Response.json(
      { error: "Server misconfigured: MCP_API_KEY is not set" },
      { status: 500 }
    );
  }
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  // Constant-time compare. This key now also unlocks the owner's Gmail, so it's worth being strict.
  if (!safeEqual(token, expected)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

// Stateless mode: a fresh server + transport per request. All real state
// (clients/tasks/follow-ups/events) lives in Google Sheets/Calendar, so the
// MCP server itself is just a router with nothing to remember between calls.
async function handle(req: NextRequest): Promise<Response> {
  const unauthorized = checkAuth(req);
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
