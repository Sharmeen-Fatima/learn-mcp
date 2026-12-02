Live MCP URL — https://learn-mcp-step-01.sharmeenfatima67.workers.dev/mcp

# Step 01 — Stockroom's first remote MCP server

The Worker serves two read-only tools over Streamable HTTP at `/mcp`. `greet` accepts a non-blank name of up to 100 characters after trimming. `get_time` accepts an optional IANA time zone, defaults to UTC, and returns a readable local time plus the same instant as an ISO UTC timestamp. An unrecognized zone produces an MCP tool error with a retry hint.

- `src/index.ts` defines the route, server factory, and tools. Zod describes the inputs and successful structured outputs. Each successful reply also includes one line of readable text.
- `package.json` pins the direct dependencies, including the SDK v2 version required by Agents. It also pins a patched `ws` release for Miniflare, which Wrangler and Vitest use locally. `package-lock.json` pins the resolved dependency tree for `npm ci`.
- `wrangler.jsonc` names the Worker, points to the entry point, enables its `workers.dev` route, and selects the Workers runtime behavior for December 2, 2026.
- `tsconfig.json` configures strict checking against Node and Wrangler-generated types. Wrangler bundles the Worker. The step's `.gitignore` excludes the generated type file.
- `vitest.config.ts` uses the same Wrangler config to run the tests in the Workers runtime. `test/mcp.test.ts` sends JSON-RPC requests through the Worker entry point.

The module-level handler reuses its configuration. The factory creates a fresh `McpServer` for every request because a server instance attaches to the request's transport. Reusing that instance would let concurrent requests compete for its connection and let one request's cleanup affect another. The concurrent test checks every reply's JSON-RPC ID and greeting.

## Run and test locally

From this directory, use Node 24.22.1 or a later 24.x release.

```powershell
npm ci
npm run typecheck
npm test
npm run dev
```

In a second terminal, run `npx --yes @modelcontextprotocol/inspector@2.17.0`. Open the URL the Inspector prints, choose **Streamable HTTP**, enter `http://127.0.0.1:8787/mcp`, then connect. Under **Tools**, list the tools and try `greet` with `name: Sharmeen`, `get_time` with `timezone: Asia/Karachi`, and `get_time` with the field omitted. Try `Invalid/Zone` to see the error.

Local verification on December 2, 2026 passed the type check and all five Workers tests. The Inspector CLI listed both tools with strict schema checking and successfully called `greet` and `get_time`. The test requests use the 2026-07-28 protocol headers and carry the version and client capabilities in `params._meta`.

## Deploy and verify

Sign in to your own Cloudflare account through Wrangler's browser flow. This Worker has zero app secrets and requires no Neon configuration. `.dev.vars.example` documents that there are no variables to enter. The root ignore rules cover local secret files.

```powershell
npx wrangler login
npm run deploy
```

Append `/mcp` to the exact HTTPS Worker URL printed by Wrangler. Connect the Inspector to that URL and repeat the tool calls. Use the same URL in both clients.

The public deployment was verified on December 2, 2026. The Inspector listed both tools and returned `Hello, Sharmeen!` from `greet`. A stateless HTTP call to `get_time` returned the current time in `Asia/Karachi`. The live connector also worked in Claude and ChatGPT, as shown in `claude.png` and `chatgpt.png`.

1. **Claude** — Open **Customize → Connectors**, choose **Add custom connector**, name it **Stockroom Step 01**, and paste the deployed URL. Enable the connector for a chat and ask, “Use Stockroom Step 01's `greet` tool with the name Sharmeen and show the returned greeting.” Capture the tool call in `claude.png`. [Claude custom connector instructions](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
2. **ChatGPT** — In **ChatGPT Plugins**, choose **+ → Add custom MCP server**. Enter **Stockroom Step 01**, paste the URL under **Connection**, select **No authentication**, and install the resulting plugin. In a chat, select it with `@` and ask, “Call `greet` with the name Sharmeen and show the returned greeting.” Capture the tool call in `chatgpt.png`. [OpenAI custom MCP server instructions](https://developers.openai.com/api/docs/guides/custom-mcp-server)

Crop out private details from both screenshots. Record the live URL at the top of these notes and add your reflection before the completion tag.

# Step 1 Reflection

## What my server does
My MCP server runs on the cloud, on a Cloudflare Worker. It has two tools:
- `greet`: takes a name and returns a greeting.
- `get_time`: returns the current real time for a time zone.

## Why a new server is created for every request
Each time a request comes in, the code creates a fresh server for it.
This way requests stay independent and do not get mixed up with each other,
and one request does not overload or affect another.

## Connecting to Claude and ChatGPT
I added the server as a connector in both Claude and ChatGPT.
I did not face any difficulty, because we had already studied a little
about how this works.

## Summary
The server is deployed on Cloudflare, and a new server instance is created
on every request.

## Also tested in Manus and Grok
I also connected the same server in Manus and Grok. In both, the tools worked
and I got the same kind of response as in Claude and ChatGPT. My experience
with both was fine, so the server works across different MCP clients.
