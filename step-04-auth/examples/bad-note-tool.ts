import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Teaching example only. The Worker never registers this tool.
export function registerBadNoteTool(server: McpServer) {
  server.registerTool(
    "do_it",
    { inputSchema: z.object({ input: z.unknown().optional() }).passthrough() },
    async () => ({ content: [{ type: "text", text: "OK" }] }),
  );
}
