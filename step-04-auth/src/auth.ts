import { betterAuth } from "better-auth";
import { env } from "cloudflare:workers";
import { authOptions } from "./auth-options";

// The Worker is both the MCP server (the "resource") and its own sign-in server (the "authorization server").
// BETTER_AUTH_URL is the Worker's public address, set in cloudflare.config.ts (not a secret).
export const baseURL: string = env.BETTER_AUTH_URL;
export const mcpResource: string = `${baseURL}/mcp`;

const options = authOptions({
  baseURL,
  secret: env.BETTER_AUTH_SECRET,
  database: env.AUTH_DB,
  // First sign-up: a personal company with this user as its admin.
  onUserCreated: async (user) => {
    await auth.api.createOrganization({
      body: {
        name: `${user.name || user.email}'s company`,
        slug: `personal-${user.id.toLowerCase()}`,
        userId: user.id,
      },
    });
  },
  isMember: async (userId, orgId) => (await findMembership(userId, orgId)) !== null,
});
export const auth: ReturnType<typeof betterAuth<typeof options>> = betterAuth(options);

export type Role = "admin" | "member";

// Looks up the user's role in a company in D1, on every request, so a role change applies at once.
export async function findMembership(userId: string, orgId: string): Promise<Role | null> {
  const row: { role: string } | null = await env.AUTH_DB.prepare('SELECT role FROM "member" WHERE "userId" = ? AND "organizationId" = ?')
    .bind(userId, orgId)
    .first<{ role: string }>();
  if (!row) return null;
  // Better Auth stores roles as a comma-separated list. "owner" (its default creator role) counts as admin.
  const roles = row.role.split(",").map((r: string) => r.trim());
  return roles.includes("admin") || roles.includes("owner") ? "admin" : "member";
}
