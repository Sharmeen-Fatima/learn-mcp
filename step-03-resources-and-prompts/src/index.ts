import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { registerNoteTools } from "./notes-tools";

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-03",
    version: "0.1.0",
  });
  registerNoteTools(server, env.NOTES);
  return server;
}

// Reuse the handler. Each request gets a fresh server and transport.
const handleMcp = createMcpHandler(createServer, { responseMode: "json" });

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname !== "/mcp") {
      return new Response("Not found", { status: 404 });
    }

    return handleMcp(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
