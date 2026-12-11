import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { registerNotePrompts } from "./notes-prompt";
import { registerNoteResources } from "./notes-resources";
import { registerNoteTools } from "./notes-tools";

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-03",
    version: "0.1.0",
  });
  // The same notes, reachable three ways: tools (the model picks), resources (the user or app picks)
  // and a prompt (the user picks).
  registerNoteTools(server, env.NOTES, () => handleMcp.notify.resourcesChanged());
  registerNoteResources(server, env.NOTES);
  registerNotePrompts(server);
  return server;
}

// Reuse the handler. Each request gets a fresh server and transport.
// handleMcp.notify publishes list-changed events to clients holding a subscriptions/listen stream
// open on this same Worker instance. Other instances don't hear it (see NOTES.md).
const handleMcp = createMcpHandler(createServer, { responseMode: "json" });

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname !== "/mcp") {
      return new Response("Not found", { status: 404 });
    }

    return handleMcp(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
