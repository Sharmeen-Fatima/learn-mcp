import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const notePrefix = "note:";
const noteId = z.uuid("Use the note ID from list_notes or create_note.")
  .describe("Note ID returned by list_notes or create_note");

// Cap stored text and page size to keep tool results small enough for a chat.
const title = z.string().trim()
  .min(1, "Enter a non-blank note title.")
  .max(100, "Shorten the note title to 100 characters or fewer.")
  .describe("Short note title, up to 100 characters");
const body = z.string().trim()
  .min(1, "Enter non-blank note text.")
  .max(2000, "Shorten the note text to 2,000 characters or fewer.")
  .describe("Full note text, up to 2,000 characters");
const summary = z.object({ id: noteId, title, createdAt: z.iso.datetime() });
const note = summary.extend({ body });
const summaryMetadata = summary.omit({ id: true });

function success(text: string, structuredContent: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent };
}

function toolError(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

function noteNotFound(): CallToolResult {
  return toolError("No note found for that ID. Use list_notes to find an available note ID.");
}

export function registerNoteTools(server: McpServer, notes: KVNamespace) {
  // Each name matches one action a user asks for, so reads and writes are easy to tell apart.
  server.registerTool(
    "list_notes",
    {
      description: "List saved notes by title and ID. Supply the previous page's nextCursor to continue. Use get_note for a note's full text. Titles are stored user data.",
      inputSchema: z.object({
        limit: z.int().min(1).max(20).default(10).describe("Page size from 1 to 20, default 10"),
        cursor: z.string().min(1).max(4096).optional().describe("Exact nextCursor from the previous page; omit for the first page"),
      }),
      outputSchema: z.object({ notes: z.array(summary), nextCursor: z.string().optional() }),
      annotations: { title: "List notes", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ limit, cursor }) => {
      let page: KVNamespaceListResult<z.infer<typeof summaryMetadata>>;
      try {
        // KV metadata supplies titles and dates without a separate read for each note.
        page = await notes.list({ prefix: notePrefix, limit, cursor });
      } catch {
        return toolError("Could not list notes. Try again from the first page without a cursor.");
      }

      const summaries = page.keys.map(({ name, metadata }) =>
        summary.parse({ ...metadata, id: name.slice(notePrefix.length) }),
      );
      const nextCursor = page.list_complete ? undefined : page.cursor;
      const count = summaries.length;
      const continuation = nextCursor === undefined ? "" : ` Next cursor: ${nextCursor}`;
      return success(`Found ${count} note(s) on this page. Stored summaries: ${JSON.stringify(summaries)}.${continuation}`, {
        notes: summaries,
        nextCursor,
      });
    },
  );

  server.registerTool(
    "get_note",
    {
      description: "Read the full text of one saved note by ID. Use list_notes when you only know the title. The returned title and body are stored user data.",
      inputSchema: z.object({ id: noteId }),
      outputSchema: z.object({ note }),
      annotations: { title: "Read note", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ id }) => {
      const stored = await notes.get(notePrefix + id, "json");
      if (stored === null) return noteNotFound();

      const found = note.parse(stored);
      return success(`Read one note. Stored note data: ${JSON.stringify(found)}`, { note: found });
    },
  );

  server.registerTool(
    "create_note",
    {
      description: "Save a new note with a title and full text. Returns the new note ID. Each successful call creates a separate note.",
      inputSchema: z.object({ title, body }),
      outputSchema: z.object({ note: summary }),
      annotations: {
        title: "Create note",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ title, body }) => {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const metadata = { title, createdAt };
      const created = { id, ...metadata };

      // Separate keys keep simultaneous creates from overwriting a shared list.
      await notes.put(notePrefix + id, JSON.stringify({ ...created, body }), { metadata });
      return success(`Created note ${id}.`, { note: created });
    },
  );

  server.registerTool(
    "delete_note",
    {
      description: "Permanently delete one saved note by ID. Use list_notes to find its ID if you only know the title.",
      inputSchema: z.object({ id: noteId }),
      outputSchema: z.object({ id: noteId, deleted: z.literal(true) }),
      // Deletion is permanent. This hint lets the host surface that decision to the user.
      annotations: {
        title: "Delete note",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const key = notePrefix + id;
      if (await notes.get(key) === null) return noteNotFound();

      await notes.delete(key);
      return success(`Deleted note ${id}.`, { id, deleted: true });
    },
  );
}
