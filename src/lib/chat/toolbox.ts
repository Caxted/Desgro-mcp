import type Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "@/lib/mcp-server";

/**
 * The assistant's hands: the very same tools Claude Code gets over MCP, run inside this app, no network hop.
 * Having one list of tools means a new tool shows up in both places, with the same safety labels.
 *
 * The one rule that matters: a tool counts as harmless only if it SAYS so (readOnlyHint: true). A tool with
 * no label, or an unknown name, is treated as a change and needs the owner's button press first.
 */

export type ToolOutput = { text: string; isError: boolean };

export type Toolbox = {
  /** The tool list in the shape the Anthropic API wants. Same order every time, so it caches. */
  tools: Anthropic.Tool[];
  has(name: string): boolean;
  /** True only for tools that declare readOnlyHint: true. */
  isReadOnly(name: string): boolean;
  call(name: string, args: Record<string, unknown>): Promise<ToolOutput>;
  close(): Promise<void>;
};

/** A tool answer longer than this is cut, with a note. Keeps one huge inbox search from costing a fortune. */
export const MAX_RESULT_CHARS = 24_000;

export async function openToolbox(server: McpServer = buildServer()): Promise<Toolbox> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "desgro-assistant", version: "1" });
  await client.connect(clientSide);

  const listed = (await client.listTools()).tools;
  const readOnly = new Set(listed.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name));
  const names = new Set(listed.map((t) => t.name));

  const tools: Anthropic.Tool[] = listed.map((t) => {
    const schema: Record<string, unknown> = { ...t.inputSchema, type: "object" };
    delete schema.$schema; // the API doesn't take it
    return {
      name: t.name,
      description: t.description ?? t.title ?? t.name,
      input_schema: schema as Anthropic.Tool["input_schema"],
    };
  });

  return {
    tools,
    has: (name) => names.has(name),
    isReadOnly: (name) => readOnly.has(name),
    async call(name, args) {
      if (!names.has(name)) return { text: "That isn't something the assistant can do.", isError: true };
      try {
        const result = await client.callTool({ name, arguments: args });
        const content = Array.isArray(result.content) ? result.content : [];
        let text = content
          .map((c) => (c && typeof c === "object" && "text" in c && typeof c.text === "string" ? c.text : ""))
          .filter(Boolean)
          .join("\n");
        if (text.length > MAX_RESULT_CHARS) {
          text = `${text.slice(0, MAX_RESULT_CHARS)}\n…(cut: the answer was too long to read in full. Ask for something narrower.)`;
        }
        return { text, isError: Boolean(result.isError) };
      } catch (e) {
        return { text: e instanceof Error ? e.message : "That didn't work.", isError: true };
      }
    },
    async close() {
      await client.close().catch(() => {});
      await server.close().catch(() => {});
    },
  };
}
