import { env, exports } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { connect } from "./oauth-flow";

// Step 3's tests, now run as a signed-in user (a fresh user and company for every test).
let token = "";
import { z } from "zod";

const endpoint = "https://worker.test/mcp";
const protocolVersion = "2026-07-28";

// Sends one MCP request. nameHeader is the tool or prompt name, or the resource URI.
async function rpc(method: string, params: Record<string, unknown> = {}, nameHeader?: string) {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": protocolVersion,
    "mcp-method": method,
    authorization: `Bearer ${token}`,
  });
  if (nameHeader) headers.set("mcp-name", nameHeader);

  const response = await exports.default.fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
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
  return JSON.parse(body) as unknown;
}

const created = z.object({ result: z.object({ structuredContent: z.object({ note: z.object({ id: z.uuid() }) }) }) });

async function createNote(title: string, body: string, tags?: string[]) {
  const args = tags === undefined ? { title, body } : { title, body, tags };
  const response = await rpc("tools/call", { name: "create_note", arguments: args }, "create_note");
  return created.parse(response).result.structuredContent.note.id;
}

beforeEach(async () => {
  token = (await connect(`user-${crypto.randomUUID()}@example.test`)).token;
  const page = await env.NOTES.list({ prefix: "org:" });
  await Promise.all(page.keys.map(({ name }) => env.NOTES.delete(name)));
});

it("offers the note:// resource template", async () => {
  expect(await rpc("resources/templates/list")).toMatchObject({
    result: { resourceTemplates: [{ uriTemplate: "note://{id}", name: "note", mimeType: "text/markdown" }] },
  });
});

it("lists each note as a resource and reads its text", async () => {
  const id = await createNote("Supplier call", "Rafiq Traders will deliver 40 cartons on Monday.", ["Supplier", "supplier"]);

  expect(await rpc("resources/list")).toMatchObject({
    result: { resources: [{ uri: `note://${id}`, name: "Supplier call", description: "Note tagged supplier" }] },
  });

  const uri = `note://${id}`;
  const read = await rpc("resources/read", { uri }, uri);
  expect(read).toMatchObject({
    result: {
      contents: [{
        uri,
        mimeType: "text/markdown",
        text: expect.stringContaining("Rafiq Traders will deliver 40 cartons on Monday."),
      }],
    },
  });
  // Tags are lowercased and de-duplicated before they are stored.
  expect(JSON.stringify(read)).toContain("Tags: supplier\\n");
});

it("returns resource-not-found for a missing or malformed note URI", async () => {
  for (const uri of [`note://${crypto.randomUUID()}`, "note://not-a-uuid"]) {
    expect(await rpc("resources/read", { uri }, uri)).toMatchObject({
      error: { message: expect.stringContaining("list_notes") },
    });
  }
});

it("filters list_notes by tag", async () => {
  const supplier = await createNote("Supplier call", "Deliver on Monday.", ["supplier"]);
  await createNote("Lunch", "Team lunch on Friday.");
  const response = await rpc("tools/call", { name: "list_notes", arguments: { tag: "SUPPLIER" } }, "list_notes");
  expect(response).toMatchObject({ result: { structuredContent: { notes: [{ id: supplier, tags: ["supplier"] }] } } });
  expect(z.object({ result: z.object({ structuredContent: z.object({ notes: z.array(z.unknown()) }) }) })
    .parse(response).result.structuredContent.notes).toHaveLength(1);
});

it("rejects a badly formed tag", async () => {
  const response = await rpc("tools/call", {
    name: "create_note",
    arguments: { title: "T", body: "B", tags: ["has space"] },
  }, "create_note");
  expect(response).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("letters, digits or hyphens") }] } });
});

it("lists the summarize_notes prompt with an optional tag argument", async () => {
  expect(await rpc("prompts/list")).toMatchObject({
    result: { prompts: [{ name: "summarize_notes", arguments: [{ name: "tag", required: false }] }] },
  });
});

it("builds the prompt with and without a tag", async () => {
  expect(await rpc("prompts/get", { name: "summarize_notes", arguments: {} }, "summarize_notes")).toMatchObject({
    result: { messages: [{ role: "user", content: { type: "text", text: expect.stringContaining("Summarize all of my saved notes") } }] },
  });
  const tagged = await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "supplier" } }, "summarize_notes");
  expect(tagged).toMatchObject({
    result: { messages: [{ content: { text: expect.stringContaining('list_notes with tag "supplier"') } }] },
  });
});
