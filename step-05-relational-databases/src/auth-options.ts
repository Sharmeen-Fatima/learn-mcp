import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import type { BetterAuthOptions } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { fetchClientMetadataResource } from "./cimd-fetch";

// Every Better Auth setting for this server, in one place. src/auth.ts uses it inside the Worker, and
// auth.cli.ts uses the same plugins so `npx auth generate` produces the matching D1 tables.
type Inputs = {
  baseURL: string;
  secret: string;
  database: BetterAuthOptions["database"];
  // After sign-up: create the user's personal company (needs the finished auth instance).
  onUserCreated: (user: { id: string; name: string; email: string }) => Promise<void>;
  // Is this user a member of this company? (used before continuing the sign-in flow)
  isMember: (userId: string, orgId: string) => Promise<boolean>;
};

export function authOptions({ baseURL, secret, database, onUserCreated, isMember }: Inputs) {
  const mcpResource = `${baseURL}/mcp`;
  return {

    appName: "Stockroom",
    baseURL,
    // Better Auth's own routes (sign-in, OAuth endpoints, ...) live under /api/auth.
    basePath: "/api/auth",
    // Signs session cookies and the oauth_query on the login page. Set with `cf workers secrets update`.
    secret,
    // D1 stores only auth data: users, sessions, companies, members and OAuth clients. Notes stay in KV.
    database,
    // Email and password sign-in: no outside sign-in provider, so no extra secrets.
    // Fictional data only, so email verification is off for this step.
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      autoSignIn: true,
    },
    // Only this Worker's own pages may call the auth API with cookies.
    trustedOrigins: [baseURL],
    // /token is the JWT plugin's session-to-JWT route. MCP clients get tokens from /oauth2/token instead.
    disabledPaths: ["/token"],
    databaseHooks: {
      user: {
        create: {
          // First sign-up: create a personal company with this user as its admin (the organization
          // plugin makes the creator the "owner" role by default; see creatorRole below).
          after: async (user: { id: string; name: string; email: string }) => {
            await onUserCreated(user);
          },
        },
      },
    },
    plugins: [
      // Companies (Better Auth calls them organizations) with members and roles.
      organization({
        // Two roles in this step: admin and member. The creator of a company is its admin.
        creatorRole: "admin",
        // Companies are created for users on sign-up, not by users themselves through the API.
        allowUserToCreateOrganization: false,
      }),
      // Signs access tokens as JWTs and publishes the public keys (JWKS) used to check them.
      jwt({ disableSettingJwtHeader: true }),
      // The OAuth 2.1 authorization server for MCP clients. It also serves the protected-resource
      // metadata, and binds every token to this server's /mcp URL (the token's audience).
      mcp({
        resource: mcpResource,
        loginPage: "/login",
        consentPage: "/consent",
        // Only "sales" is our own scope; the rest are standard sign-in scopes.
        scopes: ["openid", "profile", "email", "offline_access", "sales"],
        // After sign-in, the user picks which company this connection works in.
        postLogin: {
          page: "/select-company",
          // Ask every time a client connects, and continue only when the session's active
          // company is one the user belongs to (setActive checks membership, we check again).
          shouldRedirect: async ({ session, isContinuation }) => {
            if (!isContinuation) return true;
            const orgId = session.activeOrganizationId as string | null | undefined;
            if (!orgId) return true;
            return !(await isMember(session.userId, orgId));
          },
          // Consent is stored per company, and the company ends up in the token as "org".
          consentReferenceId: ({ session }) => (session.activeOrganizationId as string | null | undefined) ?? undefined,
        },
        customAccessTokenClaims: ({ referenceId }) => (referenceId ? { org: referenceId } : {}),
        // Dynamic Client Registration stays on only as the spec's fallback for clients without CIMD.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
      }),
      // Client ID Metadata Documents: a client's ID is the URL of its own description, which we fetch.
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  } satisfies BetterAuthOptions;
}
