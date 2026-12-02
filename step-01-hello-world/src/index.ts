import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.1.0",
  });

  server.registerTool(
    "greet",
    {
      description: "Return a friendly greeting for the supplied name.",
      inputSchema: z.object({
        name: z.string().trim().min(1).max(100).describe("Name of the person to greet"),
      }),
      outputSchema: z.object({ greeting: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}!`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      description: "Return the current time in an IANA time zone. Omit the zone for UTC.",
      inputSchema: z.object({
        timezone: z.string().trim().max(100).regex(/^[A-Za-z]/)
          .describe("IANA time zone such as Asia/Karachi or UTC")
          .optional(),
      }),
      outputSchema: z.object({
        timezone: z.string(),
        utc: z.iso.datetime(),
        localTime: z.string(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ timezone = "UTC" }) => {
      const now = new Date();
      let localTime: string;
      try {
        localTime = new Intl.DateTimeFormat("en-GB", {
          timeZone: timezone,
          dateStyle: "medium",
          timeStyle: "long",
        }).format(now);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return {
          isError: true,
          content: [{ type: "text", text: "Use a valid IANA time zone, such as Asia/Karachi or UTC." }],
        };
      }

      return {
        content: [{ type: "text", text: `${localTime} (${timezone})` }],
        structuredContent: { timezone, utc: now.toISOString(), localTime },
      };
    },
  );

  return server;
}

// The handler is reusable. Each request gets its own server and transport.
const handleMcp = createMcpHandler(createServer, { responseMode: "json" });

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname !== "/mcp") {
      return new Response("Not found", { status: 404 });
    }

    return handleMcp(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
