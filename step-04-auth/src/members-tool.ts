import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import type { Tenant } from "./tenant";

const member = z.object({
  name: z.string(),
  email: z.string(),
  role: z.string(),
  joinedAt: z.string(),
});

// An admin-only tool: it shows the role check at work. The company is the caller's own company from the token,
// so even an admin can only ever list members of the company they connected with.
export function registerMemberTools(server: McpServer, tenant: Tenant) {
  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description: "Admins only: list the people in your company with their roles. Members get a permission error.",
      inputSchema: z.object({}),
      outputSchema: z.object({ members: z.array(member) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (): Promise<CallToolResult> => {
      if (tenant.role !== "admin") {
        return {
          isError: true,
          content: [{
            type: "text",
            text: "403 Forbidden: only company admins can list members. Ask an admin of your company if you need this list.",
          }],
        };
      }

      const { results } = await env.AUTH_DB.prepare(
        'SELECT u."name" AS name, u."email" AS email, m."role" AS role, m."createdAt" AS joinedAt ' +
          'FROM "member" m JOIN "user" u ON u."id" = m."userId" WHERE m."organizationId" = ? ORDER BY m."createdAt"',
      ).bind(tenant.orgId).all<{ name: string; email: string; role: string; joinedAt: string | number }>();

      const members = results.map((r: { name: string; email: string; role: string; joinedAt: string | number }) => ({ ...r, joinedAt: new Date(r.joinedAt).toISOString() }));
      return {
        content: [{ type: "text", text: `Your company has ${members.length} member(s). Stored user data: ${JSON.stringify(members)}` }],
        structuredContent: { members },
      };
    },
  );
}
