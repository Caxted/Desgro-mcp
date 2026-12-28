import { serverMetadata } from "@/lib/claude/oauth";

export const dynamic = "force-dynamic";

/** How signing in works here (RFC 8414). Public on purpose: it holds only this site's addresses. */
export const GET = () => Response.json(serverMetadata());
