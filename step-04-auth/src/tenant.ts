import type { JWTPayload } from "jose";
import { findMembership, type Role } from "./auth";

// Who is calling, taken only from the verified access token plus a fresh membership lookup.
// Tools receive this object; nothing in it ever comes from tool arguments.
export type Tenant = { userId: string; orgId: string; role: Role };

export class TenantError extends Error {
  constructor(message: string, readonly status: 401 | 403) {
    super(message);
  }
}

export async function tenantFromClaims(claims: JWTPayload): Promise<Tenant> {
  // requireMcpAuth has already checked the token's signature, issuer, audience (this /mcp URL) and expiry.
  const userId = typeof claims.sub === "string" ? claims.sub : undefined;
  const orgId = typeof claims.org === "string" ? claims.org : undefined;
  if (!userId || !orgId) {
    throw new TenantError("This token is not tied to a user and a company. Disconnect and connect again to choose a company.", 401);
  }

  // Looked up on every request, so removing someone from a company (or changing their role) works at once,
  // even while their old token is still valid.
  const role = await findMembership(userId, orgId);
  if (!role) throw new TenantError("You are no longer a member of this company. Connect again and choose a company you belong to.", 403);
  return { userId, orgId, role };
}
