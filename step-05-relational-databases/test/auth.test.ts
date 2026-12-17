import { env, exports } from "cloudflare:workers";
import { Client } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CimdFetchError, fetchClientMetadataResource } from "../src/cimd-fetch";
import { callTool, connect, mcp, origin } from "./oauth-flow";

const uniqueEmail = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`;

// Gives a company its own copy of the sample sales, as `npm run db:seed` does on Neon.
async function seed(orgId: string) {
  const client = new Client({ connectionString: env.DATABASE_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    await client.query("SELECT staging.seed_company($1)", [orgId]);
  } finally {
    await client.end();
  }
}

// Adds a user to another company as a plain member, the way an admin's invitation would.
async function addMember(orgId: string, userId: string, role: "member" | "admin" = "member") {
  await env.AUTH_DB.prepare('INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString())
    .run();
}

describe("sign-in on /mcp", () => {
  it("answers 401 with discovery info when there is no token", async () => {
    const response = await mcp(null, "tools/list");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);
  });

  it("answers 401 to a made-up or tampered token", async () => {
    expect((await mcp("not-a-real-token", "tools/list")).status).toBe(401);
    const { token } = await connect(uniqueEmail("tamper"));
    const [header, payload, signature] = token.split(".");
    const claims = JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/")));
    const forged = btoa(JSON.stringify({ ...claims, org: "someone-elses-company" })).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    expect((await mcp(`${header}.${forged}.${signature}`, "tools/list")).status).toBe(401);
  });

  it("publishes the discovery documents clients need", async () => {
    const resource = await (await exports.default.fetch(`${origin}/.well-known/oauth-protected-resource/mcp`)).json();
    expect(resource).toMatchObject({ resource: `${origin}/mcp`, authorization_servers: [`${origin}/api/auth`] });
    const server = await (await exports.default.fetch(`${origin}/.well-known/oauth-authorization-server/api/auth`)).json();
    expect(server).toMatchObject({ client_id_metadata_document_supported: true, code_challenge_methods_supported: ["S256"] });
  });

  it("puts the user and the chosen company in the token, and creates a personal company on sign-up", async () => {
    const alice = await connect(uniqueEmail("alice"));
    expect(alice.userId).toBeTruthy();
    expect(alice.orgId).toBeTruthy();
    const members = await callTool(alice.token, "list_company_members");
    expect(members.body.result.structuredContent.members).toHaveLength(1);
  });

  it("keeps working for clients on the older 2025 protocol", async () => {
    const { token } = await connect(uniqueEmail("legacy"));
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
    const init = await exports.default.fetch(`${origin}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } } }),
    });
    expect(init.status).toBe(200);
    expect(await init.text()).toContain("learn-mcp-step-05");
    const list = await exports.default.fetch(`${origin}/mcp`, {
      method: "POST",
      headers: { ...headers, "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    expect(await list.text()).toContain("list_company_members");
  });
});

describe("tenant isolation", () => {
  it("only ever answers from the signed-in company's own sales", async () => {
    const alice = await connect(uniqueEmail("alice"));
    const bob = await connect(uniqueEmail("bob"));
    expect(bob.orgId).not.toBe(alice.orgId);
    await seed(alice.orgId);

    const forAlice = await callTool(alice.token, "answer_business_question", { question: "best_customers", limit: 3 });
    expect(forAlice.body.result.structuredContent.rows).toHaveLength(3);

    // Bob's company has no sales, and nothing of Alice's (or the demo company's) leaks into his answers.
    for (const question of ["best_customers", "monthly_revenue", "top_products"]) {
      const forBob = await callTool(bob.token, "answer_business_question", { question });
      expect(forBob.body.result.structuredContent.rows).toEqual([]);
    }
    const schema = await callTool(bob.token, "describe_schema");
    expect(schema.body.result.structuredContent.rowsInYourCompany).toMatchObject({ customers: 0, orders: 0 });
  });

  it("has no tool input that could name another company", async () => {
    const { token } = await connect(uniqueEmail("alice"));
    const tools = (await mcp(token, "tools/list")).body.result.tools as { name: string; inputSchema: { properties?: Record<string, unknown> } }[];
    for (const tool of tools) {
      const inputs = Object.keys(tool.inputSchema.properties ?? {});
      expect(inputs.filter((name) => /org|company|tenant|user|sql/i.test(name)), tool.name).toEqual([]);
    }
  });
});

describe("roles", () => {
  it("lets an admin list members and gives a member a clear 403 error", async () => {
    const alice = await connect(uniqueEmail("alice"));
    const bobFirst = await connect(uniqueEmail("bob"));
    await addMember(alice.orgId, bobFirst.userId);
    const companies = await (await bobFirst.browser.fetch("/api/auth/organization/list")).json() as { id: string; name: string }[];
    const bob = await connect("unused", { browser: bobFirst.browser, orgName: companies.find((c) => c.id === alice.orgId)!.name });

    const asAdmin = await callTool(alice.token, "list_company_members");
    expect(asAdmin.body.result.structuredContent.members.map((m: { role: string }) => m.role).sort()).toEqual(["admin", "member"]);

    const asMember = await callTool(bob.token, "list_company_members");
    expect(asMember.body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("403") }] });
  });

  it("checks membership on every request, so a removed member is locked out at once", async () => {
    const alice = await connect(uniqueEmail("alice"));
    const bobFirst = await connect(uniqueEmail("bob"));
    await addMember(alice.orgId, bobFirst.userId);
    const companies = await (await bobFirst.browser.fetch("/api/auth/organization/list")).json() as { id: string; name: string }[];
    const bob = await connect("unused", { browser: bobFirst.browser, orgName: companies.find((c) => c.id === alice.orgId)!.name });
    expect((await callTool(bob.token, "describe_schema")).status).toBe(200);

    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "organizationId" = ? AND "userId" = ?').bind(alice.orgId, bob.userId).run();
    expect((await callTool(bob.token, "describe_schema")).status).toBe(403);
  });
});

describe("Client ID Metadata Document fetcher", () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubFetch = (status: number) => {
    const fake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(status === 304 || status >= 300 && status < 400 ? null : '{"client_name":"x"}', {
      status,
      headers: status >= 300 && status < 400 && status !== 304 ? { location: "https://elsewhere.test/" } : {},
    }));
    vi.stubGlobal("fetch", fake);
    return fake;
  };

  it.each([301, 302, 303, 307, 308])("refuses a %i redirect", async (status) => {
    stubFetch(status);
    await expect(fetchClientMetadataResource("https://client.test/meta.json")).rejects.toBeInstanceOf(CimdFetchError);
  });

  it("lets 304 Not Modified through for cache revalidation", async () => {
    stubFetch(304);
    expect((await fetchClientMetadataResource("https://client.test/meta.json", { headers: { "if-none-match": '"v1"' } })).status).toBe(304);
  });

  it("returns a normal document and never follows redirects itself", async () => {
    const fake = stubFetch(200);
    expect((await fetchClientMetadataResource("https://client.test/meta.json")).status).toBe(200);
    expect(fake.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("refuses plain http and oversized documents", async () => {
    await expect(fetchClientMetadataResource("http://client.test/meta.json")).rejects.toBeInstanceOf(CimdFetchError);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x".repeat(70 * 1024))));
    await expect(fetchClientMetadataResource("https://client.test/meta.json")).rejects.toBeInstanceOf(CimdFetchError);
  });
});

describe("the login page path a new user really takes", () => {
  it("sends an unsigned-in user to /login, then after sign-up straight on to choosing a company", async () => {
    const register = await exports.default.fetch(`${origin}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "Test", redirect_uris: ["https://client.test/cb"], token_endpoint_auth_method: "none" }),
    });
    const { client_id } = await register.json() as { client_id: string };
    const query = new URLSearchParams({
      response_type: "code", client_id, redirect_uri: "https://client.test/cb", scope: "openid sales",
      state: "s", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", resource: `${origin}/mcp`,
    });
    const toLogin = await exports.default.fetch(`${origin}/api/auth/oauth2/authorize?${query}`, { redirect: "manual" });
    const loginUrl = new URL(toLogin.headers.get("location") ?? "", origin);
    expect(loginUrl.pathname).toBe("/login");

    const page = await exports.default.fetch(`${origin}/login${loginUrl.search}`);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");

    const signUp = await exports.default.fetch(`${origin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", origin },
      body: JSON.stringify({ name: "New User", email: uniqueEmail("new"), password: "correct-horse-battery", oauth_query: loginUrl.search.slice(1) }),
    });
    const body = await signUp.json() as { url?: string };
    expect(new URL(body.url ?? "", origin).pathname).toBe("/select-company");
  });

  it("rejects a login page query that was changed (bad signature)", async () => {
    const response = await exports.default.fetch(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", origin },
      body: JSON.stringify({ email: "x@example.test", password: "whatever-123", oauth_query: "client_id=evil&sig=forged&exp=9999999999" }),
    });
    expect(response.status).toBe(400);
  });
});
