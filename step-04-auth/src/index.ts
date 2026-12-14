import { requireMcpAuth } from "@better-auth/mcp";
import { AsyncLocalStorage } from "node:async_hooks";
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { auth, mcpResource } from "./auth";
import { registerMemberTools } from "./members-tool";
import { registerNotePrompts } from "./notes-prompt";
import { registerNoteResources } from "./notes-resources";
import { noteStoreFor, registerNoteTools } from "./notes-tools";
import { servePage } from "./pages";
import { TenantError, tenantFromClaims, type Tenant } from "./tenant";

// AsyncLocalStorage (from the nodejs_compat flag) carries the tenant through one request.
class AsyncLocalStorageShim<T> {
  private readonly storage = new AsyncLocalStorage<T>();
  run<R>(value: T, fn: () => R): R {
    return this.storage.run(value, fn);
  }
  get(): T {
    const value = this.storage.getStore();
    if (value === undefined) throw new Error("No signed-in user for this request.");
    return value;
  }
}

function createServer(tenant: Tenant) {
  const server = new McpServer({ name: "learn-mcp-step-04", version: "0.1.0" });
  // Every note tool, resource and prompt works on this one user's notes in this one company.
  const store = noteStoreFor(env.NOTES, tenant.orgId, tenant.userId);
  registerNoteTools(server, store, () => handleMcp.notify.resourcesChanged());
  registerNoteResources(server, store);
  registerNotePrompts(server);
  registerMemberTools(server, tenant);
  return server;
}

// The tenant for the request being handled. createMcpHandler builds a fresh server for every request
// inside tenantStore.run(), so each server sees only its own request's tenant.
const tenantStore = new AsyncLocalStorageShim<Tenant>();

// responseMode "json" answers each POST with one JSON body. The default (legacy: allowed) keeps the
// older 2025 protocol working, which Claude and ChatGPT still use to connect.
const handleMcp = createMcpHandler(() => createServer(tenantStore.get()), { responseMode: "json" });

// requireMcpAuth checks the bearer token (signature, issuer, audience = this /mcp URL, expiry). Without
// a valid token it answers 401 with a WWW-Authenticate header pointing to our discovery document.
function protectedMcp(request: Request, ctx: ExecutionContext) {
  return requireMcpAuth(auth, async (req, claims) => {
    let tenant: Tenant;
    try {
      tenant = await tenantFromClaims(claims);
    } catch (error) {
      if (error instanceof TenantError) return jsonError(error.status, error.message);
      throw error;
    }
    return tenantStore.run(tenant, () => handleMcp(req, env, ctx));
  }, { resource: mcpResource })(request);
}

export default {
  async fetch(request: Request, _env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);

    // Discovery: clients read these to find where to sign in (RFC 9728 and RFC 8414).
    if (pathname.startsWith("/.well-known/oauth-authorization-server") || pathname.startsWith("/.well-known/openid-configuration")) {
      return oauthProviderAuthServerMetadata(auth)(request);
    }
    if (pathname.startsWith("/.well-known/oauth-protected-resource")) return auth.handler(request);

    // Better Auth: sign-in, sign-up, companies and the OAuth endpoints (/authorize, /token, ...).
    if (pathname.startsWith("/api/auth/")) return auth.handler(request);

    const html = request.method === "GET" ? servePage(pathname) : null;
    if (html) return html;

    if (pathname === "/mcp") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
      return protectedMcp(request, ctx);
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

function jsonError(status: number, message: string) {
  return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message } }, { status });
}

