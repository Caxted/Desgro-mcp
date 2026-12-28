import { resourceMetadata } from "@/lib/claude/oauth";

export const dynamic = "force-dynamic";

/** The same answer at the address made from the MCP path, which is the one Claude tries first. */
export const GET = () => Response.json(resourceMetadata());
