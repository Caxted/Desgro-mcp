import { resourceMetadata } from "@/lib/claude/oauth";

export const dynamic = "force-dynamic";

/** Tells Claude where to sign in for /api/mcp. Public on purpose: it holds only this site's addresses. */
export const GET = () => Response.json(resourceMetadata());
