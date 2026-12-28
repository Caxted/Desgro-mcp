import type { NextRequest } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { checkAccess, signInHeader } from "@/lib/claude/oauth";
import { buildServer } from "@/lib/mcp-server";
import { checkMcpToken } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 401 plus where to sign in, which is what makes Claude open the sign-in page. */
const signIn = (error: string) => Response.json({ error }, { status: 401, headers: { "WWW-Authenticate": signInHeader() } });

/**
 * Two ways in. The Claude connection (src/lib/claude/oauth.ts) can only read. The connection key can also make changes.
 * The connection key is made in Setup (only a fingerprint of it is kept); the MCP_API_KEY variable still works
 * until one is made. It unlocks the owner's calendar, inbox and sheet, so every outcome except "ok" keeps the caller out.
 */
async function checkAuth(req: NextRequest): Promise<Response | { readOnly: boolean }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  try {
    if (token && (await checkAccess(token))) return { readOnly: true };
  } catch {
    return Response.json({ error: "Couldn't check the sign-in just now. Try again in a minute." }, { status: 503 });
  }
  switch (await checkMcpToken(token)) {
    case "ok":
      return { readOnly: false };
    case "off":
      return signIn("Not connected. In Claude, press Connect. For other apps, the site owner creates a connection key in Setup.");
    case "error":
      return Response.json({ error: "Couldn't check the key just now. Try again in a minute." }, { status: 503 });
    default:
      return signIn("Unauthorized");
  }
}

// Stateless mode: a fresh server + transport per request. All real state
// (clients/tasks/follow-ups/events) lives in Google Sheets/Calendar, so the
// MCP server itself is just a router with nothing to remember between calls.
async function handle(req: NextRequest): Promise<Response> {
  const access = await checkAuth(req);
  if (access instanceof Response) return access;

  const server = buildServer(access);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
