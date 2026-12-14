import { env, exports } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { connect } from "./oauth-flow";

// Step 3's tests, now run as a signed-in user (a fresh user and company for every test).
let token = "";
import { z } from "zod";

const endpoint = "https://worker.test/mcp";
const protocolVersion = "2026-07-28";

async function requestMcp(
  id: number,
  method: string,
  params?: { name: string; arguments: Record<string, unknown> },
) {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": protocolVersion,
    "mcp-method": method,
    authorization: `Bearer ${token}`,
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

function callTool(name: string, args: Record<string, unknown> = {}, id = 1) {
  return requestMcp(id, "tools/call", { name, arguments: args });
}

const createdResponse = z.object({
  result: z.object({
    structuredContent: z.object({ note: z.object({ id: z.uuid() }) }),
  }),
});

async function createNote(title: string, body: string, requestId = 1) {
  const response = await callTool("create_note", { title, body }, requestId);
  return createdResponse.parse(response).result.structuredContent.note.id;
}

beforeEach(async () => {
  token = (await connect(`user-${crypto.randomUUID()}@example.test`)).token;
  // Each test starts with an empty local namespace.
  const page = await env.NOTES.list({ prefix: "org:" });
  await Promise.all(page.keys.map(({ name }) => env.NOTES.delete(name)));
});

it("lists the four notes tools and the admin tool with their action hints", async () => {
  const response = await requestMcp(1, "tools/list");
  expect(response).toMatchObject({
    result: {
      tools: [
        { name: "list_notes", annotations: { readOnlyHint: true } },
        { name: "get_note", annotations: { readOnlyHint: true } },
        {
          name: "create_note",
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        },
        { name: "delete_note", annotations: { readOnlyHint: false, destructiveHint: true } },
        { name: "list_company_members", annotations: { readOnlyHint: true } },
      ],
    },
  });
}, 15000);

it("creates and reads a note in separate requests, then deletes it", async () => {
  const id = await createNote("  Karachi Foods  ", "  Send a price list on Friday.  ");
  expect(await callTool("get_note", { id })).toMatchObject({
    result: {
      content: [{ type: "text", text: expect.stringContaining("Send a price list on Friday.") }],
      structuredContent: {
        note: { id, title: "Karachi Foods", body: "Send a price list on Friday." },
      },
    },
  });
  expect(await callTool("delete_note", { id })).toMatchObject({
    result: { structuredContent: { id, deleted: true } },
  });
  expect(await callTool("get_note", { id })).toMatchObject({
    result: {
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("Use list_notes") }],
    },
  });
});

it("keeps concurrent creates separate and lists summaries a page at a time", async () => {
  const ids = await Promise.all([
    createNote("First note", "First note's full text.", 1),
    createNote("Second note", "Second note's full text.", 2),
  ]);
  expect(new Set(ids).size).toBe(2);

  const pageSchema = z.object({
    result: z.object({
      structuredContent: z.object({
        notes: z.array(z.strictObject({ id: z.uuid(), title: z.string(), tags: z.array(z.string()), createdAt: z.iso.datetime() })),
        nextCursor: z.string().optional(),
      }),
    }),
  });
  const first = pageSchema.parse(await callTool("list_notes", { limit: 1 })).result.structuredContent;
  expect(first.notes).toHaveLength(1);
  expect(first.nextCursor).toEqual(expect.any(String));

  const second = pageSchema.parse(await callTool("list_notes", {
    limit: 1,
    cursor: first.nextCursor,
  })).result.structuredContent;
  expect(second.notes).toHaveLength(1);
  expect(second).not.toHaveProperty("nextCursor");
  expect([...first.notes, ...second.notes].map(({ id }) => id).sort()).toEqual(ids.sort());
});

it("returns a clear error when asked to delete a missing note", async () => {
  expect(await callTool("delete_note", { id: crypto.randomUUID() })).toMatchObject({
    result: {
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("Use list_notes") }],
    },
  });
});

it("rejects invalid input before writing to KV", async () => {
  const blankTitle = await callTool("create_note", { title: "  ", body: "Content" });
  expect(blankTitle).toMatchObject({
    result: {
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("Enter a non-blank note title") }],
    },
  });
  expect(await callTool("get_note", { id: "invalid" })).toMatchObject({
    result: {
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("Use the note ID") }],
    },
  });
  expect(await callTool("list_notes", { limit: 21 })).toMatchObject({ result: { isError: true } });
  expect(await callTool("list_notes")).toMatchObject({
    result: { structuredContent: { notes: [] } },
  });
});
