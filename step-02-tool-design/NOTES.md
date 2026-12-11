Live MCP URL — https://learn-mcp-step-02.sharmeenfatima67.workers.dev/mcp

# Step 02 — Stockroom notes

The Worker registers four tools for account notes. `list_notes` returns a page of titles and IDs. `get_note` returns the full note by ID. `create_note` saves a title and body under a new ID. `delete_note` removes one note by ID.

The module-level handler creates a fresh MCP server for each request. Workers KV stores each note at a separate key so a later request can read it and concurrent creates can write independently. List pages read short summaries from KV metadata. The full text is only needed when opening a note.

## Compare the tool definitions

[`do_it`](examples/bad-note-tool.ts) is a deliberately vague example. Its name gives the model no action to match against the user's request. The input can be nearly anything, and `OK` gives the model no ID or fields it can use in a follow-up. The Worker registers only the four notes tools.

[`get_note`](src/notes-tools.ts) names the action and the object, explains that it returns the full note, and requires the ID returned by `list_notes` or `create_note`. It labels the title and body as stored user data and gives the model a next step if the ID is unknown. Keeping `delete_note` separate lets the host distinguish a read from a permanent deletion.

## Local verification

From this directory, run `npm ci`, `npm run typecheck`, and `npm test`. Run `npm run dev -- --local` to use simulated KV. Connect the MCP Inspector over Streamable HTTP to the local `/mcp` URL printed by Wrangler. Create a fictional note, list the summaries, open the note by ID, and delete it. Then try to open it again to see the missing-note error.

The typecheck and all five Workers tests passed. The Inspector passed strict schema checking and exercised all four tools, including the missing-note error after deletion.

## Deployment

The `NOTES` binding points to the dedicated `learn-mcp-step-02-notes` namespace. To deploy this Worker again from the step directory, run `npm run deploy`. Local development with `npm run dev -- --local` still uses simulated KV. Workers KV can take time to reflect changes across regions. Use fictional notes when testing the live, unauthenticated demo.

Live verification listed all four tools, created a fictional note, found it in the list, read its body by ID, and deleted it. Reading the same ID again returned the missing-note error and its hint to use `list_notes`.
