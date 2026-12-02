import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const endpoint = "https://worker.test/mcp";
const protocolVersion = "2026-07-28";

async function requestMcp(
  id: number,
  method: string,
  params?: { name: string; arguments: Record<string, string> },
) {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": protocolVersion,
    "mcp-method": method,
  });
  if (params) headers.set("mcp-name", params.name);

  const response = await exports.default.fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });

  const body = await response.text();
  expect(response.status, body).toBe(200);
  expect(response.headers.has("mcp-session-id")).toBe(false);
  return JSON.parse(body) as unknown;
}

it("lists the two tools without a prior request", async () => {
  const response = await requestMcp(1, "tools/list");
  expect(response).toMatchObject({
    result: {
      tools: [
        { name: "greet", inputSchema: { required: ["name"] } },
        { name: "get_time", inputSchema: { properties: { timezone: { type: "string" } } } },
      ],
    },
  });
}, 15000);

it("returns the right greeting for each of 20 concurrent requests", async () => {
  const names = Array.from({ length: 20 }, (_, index) => `Guest ${index + 1}`);

  const responses = await Promise.all(
    names.map((name, index) => requestMcp(index + 1, "tools/call", {
      name: "greet",
      arguments: { name },
    })),
  );

  responses.forEach((response, index) => {
    const greeting = `Hello, ${names[index]}!`;
    expect(response).toMatchObject({
      id: index + 1,
      result: {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      },
    });
  });
});

it("rejects a blank name", async () => {
  const response = await requestMcp(1, "tools/call", {
    name: "greet",
    arguments: { name: "   " },
  });
  expect(response).toMatchObject({ result: { isError: true } });
});

it("defaults to UTC and accepts a named time zone", async () => {
  for (const timezone of [undefined, "Asia/Karachi"]) {
    const response = await requestMcp(1, "tools/call", {
      name: "get_time",
      arguments: timezone ? { timezone } : {},
    });

    expect(response).toMatchObject({
      result: {
        structuredContent: {
          timezone: timezone ?? "UTC",
          utc: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
          localTime: expect.stringMatching(timezone ? /(?:GMT|UTC)\+0?5/ : /GMT|UTC/),
        },
      },
    });
  }
});

it("returns a recoverable error for an unknown time zone", async () => {
  const response = await requestMcp(1, "tools/call", {
    name: "get_time",
    arguments: { timezone: "Invalid/Zone" },
  });
  expect(response).toMatchObject({
    result: {
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("valid IANA time zone") }],
    },
  });
});
