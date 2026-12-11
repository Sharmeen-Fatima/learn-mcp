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

## How it works, in plain words

**The tools.** There are four small tools instead of one big `manage_notes` tool, one for each thing a user asks for:

| Tool | What it does | Annotations | Why |
| --- | --- | --- | --- |
| `list_notes` | One page of titles, IDs and dates (1 to 20, default 10) plus a `nextCursor` | read-only | Short summaries keep the chat's context small. The full text is only fetched when it is needed |
| `get_note` | The full title and body of one note by ID | read-only | Reading one note does not cost a whole list |
| `create_note` | Saves a title (up to 100 characters) and body (up to 2,000) under a new UUID | not idempotent | Each call makes a new note, and the host knows that |
| `delete_note` | Permanently removes one note by ID | `destructiveHint: true`, idempotent | The host can ask the user before calling it. Splitting tools is what makes that possible: a read and a delete get different hints |

**Schemas.** Each input is one Zod schema. It gives the TypeScript type, the run-time check and the JSON Schema that the client sees, so they can't drift apart. Bad input is rejected before the handler runs, with a message that says how to fix it (for example "Shorten the note title to 100 characters or fewer"). IDs must be UUIDs, so the model cannot pass a title where an ID belongs.

**Results.** Every success returns `structuredContent` that matches an `outputSchema` (for code and widgets) plus a short text line (for the model and the user).

**Errors.** A missing note is not a crash or an empty success. It is an `isError` result that says what happened and what to do next ("Use list_notes to find an available note ID"), so the model can recover on its own.

**Storage: Workers KV, not memory.** Many copies of the Worker answer requests in many places, and any copy can answer the next call. A note kept in one copy's memory would be missing from the others and lost on restart. KV is shared by every copy. Each note has its own key (`note:<uuid>`), so two creates at the same moment never overwrite a shared list. The title and date also go in the key's metadata, so `list_notes` gets every summary from one `list` call without reading each note. KV is eventually consistent: a new note can take up to about a minute to show in other regions. That is fine for notes.

**A fresh server for each request.** `createMcpHandler` builds a new `McpServer` for every request. The server keeps no state between calls, which matches how Workers run.

**Security choices.**
- Note text is labelled "stored user data" in the descriptions and results, so the model treats it as data, not as instructions (a defence against prompt injection from a note's body).
- `delete_note` is marked destructive, so clients can ask for confirmation.
- Limits on lengths and page size stop very large inputs and results.
- The step has no secrets. The KV namespace ID in `wrangler.jsonc` is not a secret. The server has **no sign-in yet** (that comes in step 4), so anyone with the URL can read and write these notes. That is why only fictional notes are used.

**The bad example.** `examples/bad-note-tool.ts` (`do_it`) shows what not to do: a name with no action, an input that accepts anything, and an "OK" result with nothing to act on. It is never registered.

## Compared with the updated step 2 README (December 2026)

The bootcamp moved from Wrangler to the Cloudflare CLI (`cf` 1.0) on 2026-12-10, after this step was built. The step's prompt now says `cf kv namespaces create` and `cloudflare.config.ts` instead of the Wrangler command and `wrangler.jsonc`. This step stays on Wrangler, because it was built and deployed before the change. AGENTS.md says a later step copied from a Wrangler step is converted with `cf migrate`, so step 3 makes the switch. The tools, KV design and checklist are otherwise the same. The README also added fifteen practice questions (not graded) whose answers go below.

Practice: (1 B, 2 A, 3 c,4 d, 5 a, 6 b, 7 d, 8 a, 9 c, 10 D, 11 a, 12 c, 13 d, 14 c, 15 b )

## Test prompts for the screenshots

Connect `https://learn-mcp-step-02.sharmeenfatima67.workers.dev/mcp` as a custom connector, then send these one at a time:

1. "Create a note titled 'Supplier call' saying: Rafiq Traders will deliver 40 cartons on Monday." (expect `create_note`)
2. "List my notes." (expect `list_notes`)
3. "Open the Supplier call note." (expect `list_notes`, then `get_note`)
4. "Delete the Supplier call note." (expect `delete_note`, and Claude should ask for confirmation)
5. "Open that note again." (expect the clear not-found error)

Save as `claude.png` (Claude choosing the right tool, prompt 3 or 4 is best) and `chatgpt.png` (the same in ChatGPT developer mode). Optional extras: `claude-delete-confirm.png`, `chatgpt-not-found.png`.

## My reflection

- What I learned:
When we connect a connector, we don't just connect it and make one
  call. We can also use it to add (create), view and delete things, whenever we need
  to do something with it.
- What was hard and how I got past it:
It wasn't very hard, because I work with these
  things on a daily basis.
- What I will learn next on my own:
In shaa Allah, I will learn plugins next.