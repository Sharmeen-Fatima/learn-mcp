import { exports } from "cloudflare:workers";
import { expect } from "vitest";

// Runs the same OAuth flow Claude or ChatGPT runs, against the Worker in tests, and returns an access token.
export const origin = "https://worker.test";
const redirectUri = "https://client.test/callback";

class Browser {
  private cookies = new Map<string, string>();

  async fetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("origin", origin);
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await exports.default.fetch(origin + path, { ...init, headers, redirect: "manual" });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (value === "" || /max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  async json(path: string, body: unknown) {
    const response = await this.fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    expect(response.status, `${path}: ${text}`).toBeLessThan(400);
    return JSON.parse(text) as Record<string, unknown>;
  }
}

function base64url(bytes: ArrayBuffer | Uint8Array) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function registerClient() {
  const response = await exports.default.fetch(`${origin}/api/auth/oauth2/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Test client", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }),
  });
  const text = await response.text();
  expect(response.status, text).toBeLessThan(300);
  return (JSON.parse(text) as { client_id: string }).client_id;
}

export type SignedIn = { token: string; userId: string; orgId: string; browser: Browser };

// Signs up (or reuses) a user, picks a company, consents, and exchanges the code for a token.
// orgName picks which of the user's companies to connect with (defaults to the first one).
export async function connect(email: string, options: { browser?: Browser; orgName?: string } = {}): Promise<SignedIn> {
  const browser = options.browser ?? new Browser();
  if (!options.browser) {
    await browser.json("/api/auth/sign-up/email", { name: email.split("@")[0], email, password: "correct-horse-battery" });
  }
  const clientId = await registerClient();

  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const authorize = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid profile email offline_access notes",
    state: "s1",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${origin}/mcp`,
  });
  const toPicker = await browser.fetch(`/api/auth/oauth2/authorize?${authorize}`);
  const pickerUrl = new URL(toPicker.headers.get("location") ?? "", origin);
  expect(pickerUrl.pathname, await toPicker.text()).toBe("/select-company");

  const companies = await (await browser.fetch("/api/auth/organization/list")).json() as { id: string; name: string }[];
  const company = options.orgName ? companies.find((c) => c.name === options.orgName) : companies[0];
  if (!company) throw new Error(`No company named ${options.orgName}`);
  await browser.json("/api/auth/organization/set-active", { organizationId: company.id });

  const afterPick = await browser.json("/api/auth/oauth2/continue", { postLogin: true, oauth_query: pickerUrl.search.slice(1) });
  let next = new URL(String(afterPick.url), origin);
  if (next.pathname === "/consent") {
    const consented = await browser.json("/api/auth/oauth2/consent", { accept: true, oauth_query: next.search.slice(1) });
    next = new URL(String(consented.url), origin);
  }
  const code = next.searchParams.get("code");
  expect(code, next.toString()).toBeTruthy();

  const tokenResponse = await exports.default.fetch(`${origin}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: code!,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    }),
  });
  const tokenText = await tokenResponse.text();
  expect(tokenResponse.status, tokenText).toBe(200);
  const token = (JSON.parse(tokenText) as { access_token: string }).access_token;
  const claims = JSON.parse(atob(token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/"))) as { sub: string; org: string };
  return { token, userId: claims.sub, orgId: claims.org, browser };
}

// Sends one MCP request with the user's token.
export async function mcp(token: string | null, method: string, params: Record<string, unknown> = {}, name?: string) {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": method,
  });
  if (name) headers.set("mcp-name", name);
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await exports.default.fetch(`${origin}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  return { status: response.status, body: JSON.parse(await response.text()) as Record<string, any>, headers: response.headers };
}

export const callTool = (token: string, name: string, args: Record<string, unknown> = {}) =>
  mcp(token, "tools/call", { name, arguments: args }, name);
