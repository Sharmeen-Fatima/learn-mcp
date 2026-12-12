Live MCP URL — https://learn-mcp-step-03.sharmeenfatima67.workers.dev/mcp

# Step 03 — Resources and prompts

The step 2 notes server, now reachable three ways: the four notes tools, each note as a **resource** at `note://{id}`, and one **prompt**, `summarize_notes`, with an optional tag. It deploys as its own Worker, `learn-mcp-step-03`, with its own KV namespace (`learn-mcp-step-03-notes`), so step 2 stays live and unchanged.

## The three MCP primitives, and who controls each

| Primitive | Who picks it | What it is here | Why it fits |
| --- | --- | --- | --- |
| **Tool** | The **model** decides to call it | `list_notes`, `get_note`, `create_note`, `delete_note` | Actions the model takes in the middle of a conversation, including writes. Annotations tell the host which are safe |
| **Resource** | The **user or the app** chooses it (for example "attach this note") | Each note at `note://{id}`, read-only, as Markdown | Read-only data that a person puts into context on purpose. No side effects, so nothing to confirm |
| **Prompt** | The **user** picks it (for example from a `/` menu) | `summarize_notes(tag?)` | A named starting message for a task the user starts. It writes the opening message; the model then does the work with the tools |

So the same note can be read by the model (`get_note`), attached by the user (`note://…`), or summarized when the user starts the prompt.

## What was built

**Resource template `note://{id}`** (`src/notes-resources.ts`). A template is one URI pattern that covers every note, instead of registering each note one by one.
- `resources/list` returns up to 100 notes, each with its title as the name and its tags in the description. It reads the titles from KV metadata, the same way `list_notes` does, so it needs no extra reads.
- `resources/read` returns one note as Markdown: title, tags, date, then the text. The description says the content is stored user data, not instructions.
- A missing note or a malformed ID gives a proper **resource-not-found** error (`ResourceNotFoundError`) that says to list resources or call `list_notes`. It doesn't crash, and it doesn't return an empty result.
- `complete` lets a client autocomplete the `{id}` part.

**Prompt `summarize_notes`** (`src/notes-prompt.ts`). It takes an optional `tag`. Its message tells the model to call `list_notes` (with that tag), follow `nextCursor`, read each note with `get_note` or an attached resource, and then summarize by tag. It also says to treat note text as data and not to create or delete anything.

**Tags** (needed for the prompt's tag argument). `create_note` now takes up to 5 tags. Each tag is 1 to 30 lowercase letters, digits or hyphens; `Supplier` becomes `supplier`, and duplicates are dropped. Tags are stored in the KV metadata, so `list_notes` and `resources/list` get them for free. `list_notes` takes an optional `tag` filter. The filter works within each page, so a filtered page can hold fewer notes than `limit`, and the description tells the model to keep following `nextCursor`.

**List-changed notification.** After `create_note` or `delete_note`, the server calls `handleMcp.notify.resourcesChanged()`. That sends `notifications/resources/list_changed`, telling clients to refetch the resource list.

**Small hardening while copying.** A note record that can't be parsed is skipped in a list, or treated as not found when read, instead of throwing an error.

## Why the notification only reaches some clients (and why that's fine)

The server is stateless: every request gets a fresh `McpServer`, and Cloudflare may run many copies of the Worker. A notification can only travel down a connection that is open. In the 2026-07-28 protocol, a client opens a long-lived `subscriptions/listen` stream for that. `notify.resourcesChanged()` publishes to an in-memory event bus inside **one** Worker copy, so only clients whose listen stream is held open on **that same copy** hear it. A client connected to another copy, or with no stream open, doesn't.

That is fine for this step:
- The notification is a hint to refetch, not data. A client that misses it still gets the right list the next time it calls `resources/list`.
- Claude and ChatGPT refetch lists on their own anyway.
- Delivering it to every copy would need shared pub/sub, such as a Durable Object (step 11), which is more than this step needs.

**Watch it arrive** (with `npm run dev` running at `http://localhost:8787`). Terminal 1 holds the stream open:

```sh
curl -N http://localhost:8787/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: subscriptions/listen' -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

Terminal 2 creates a note while it is open:

```sh
curl http://localhost:8787/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/call' -H 'mcp-name: create_note' -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Supplier call","body":"Rafiq Traders will deliver 40 cartons on Monday.","tags":["supplier"]},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

Terminal 1 first prints `notifications/subscriptions/acknowledged`, then `notifications/resources/list_changed` as soon as the note is created. This was checked locally with `cf dev`. On Windows PowerShell, use `curl.exe`, and put the JSON in a file passed as `-d "@body.json"`.

## Why MCP prompts are rarely used today, and how skills differ

Prompts are still in the MCP spec and are not deprecated, but few servers ship them:
- **The user must find and pick them.** A prompt only runs when someone opens the client's prompt menu and chooses it. Most users never do, and some clients don't show prompts at all, or show them differently.
- **They only write the first message.** A prompt can't carry a longer procedure, reference files or scripts.

A **skill served over MCP** (step 10) is a reusable procedure (instructions plus files) that the **model** loads **when it needs it**. Only the skill's short description sits in context until the task matches; then the model reads the full instructions. Nobody has to remember a menu, and the same skill works in every client that supports skills. So:

| | Prompt | Skill over MCP |
| --- | --- | --- |
| Who picks it | The user, from a menu | The model, when the task matches its description |
| When it loads | Only when picked, as the opening message | Description always; full instructions only when needed |
| What it can carry | A message template with arguments | Instructions, reference files and scripts |
| Across clients | Shown differently, or not at all | One format the model reads the same way |

`summarize_notes` stays as a prompt here because this step teaches the primitive. Step 10 would move a procedure like it into a skill.

## Tool, resource or prompt? A review of the whole server

| Feature | Kind | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model needs to find notes on its own, with paging and a tag filter |
| `get_note` | Tool | The model reads a note when a conversation needs it. It overlaps with the resource on purpose: the tool is for the model, the resource is for the user |
| `create_note` | Tool | It writes data, so it must be a tool (resources are read-only) |
| `delete_note` | Tool | It is destructive. As a tool it carries `destructiveHint: true`, so the host can ask first |
| `note://{id}` | Resource | Read-only text a person attaches on purpose |
| `summarize_notes` | Prompt | A task the user starts. Better as a skill later (step 10) |

Suggestions: nothing should move now. A "tag list" (which tags exist) could become a static resource, such as `notes://tags`, if users want to browse tags. Keep the writes as tools.

## Copying from step 2, and the move to the Cloudflare CLI

- Copied step 2's source and config, renamed `learn-mcp-step-02` to `learn-mcp-step-03` everywhere, and set the compatibility date to 2026-12-11. The plain copy was committed first, because `cf migrate` refuses to run with uncommitted changes.
- Ran `cf migrate --dry-run`, then `cf migrate`. That turned `wrangler.jsonc` into a typed `cloudflare.config.ts`. Then, as AGENTS.md asks, the step moved to Cloudflare's Vite plugin (`vite.config.ts`), and `wrangler` was removed.
- `package.json` scripts are now `cf dev`, `cf build`, `cf deploy`, and `typecheck` runs `cf workers types && tsc`.
- Tests read `cloudflare.config.ts` through `cloudflareTest({ config: true })`. The Vitest plugin was updated to 1.11.3, because the older runtime didn't know the new compatibility date.
- The step has its own KV namespace binding. Step 2's namespace is untouched.

## Local verification

- `npm run typecheck`: passes.
- `npm test`: 12 tests pass (5 from step 2, plus 7 new). The new tests cover the template, the list and read of a note resource, resource-not-found for a missing and a malformed URI, the tag filter, a rejected bad tag, and the prompt with and without a tag.
- `npx cf build`: builds.
- `cf dev` with curl: the listen stream received `notifications/resources/list_changed` after a create. An older-protocol client (2025-06-18) also sees `resources`, `prompts` and the template, and the server advertises `listChanged` for them.

## Live verification

Deployed with `npm run deploy` (`cf deploy`) as `learn-mcp-step-03`, bound to the `learn-mcp-step-03-notes` namespace. Against the live `/mcp` URL: `tools/list` shows the four tools, `resources/templates/list` shows `note://{id}`, and `prompts/list` shows `summarize_notes` with its optional `tag`. A fictional note was created, read back through `resources/read` as Markdown with its tag, and deleted. Reading it again returned the resource-not-found error.

## Deployment (run in your own terminal, in `step-03-resources-and-prompts/`)

1. `npm install`
2. `npx cf auth whoami` (if not signed in: `npx cf auth login`, then approve in the browser)
3. `npx cf kv namespaces create --title learn-mcp-step-03-notes`. Copy the `id` it prints into `cloudflare.config.ts` in place of `REPLACE_WITH_STEP_03_NAMESPACE_ID`.
4. `npm run deploy`
5. Put the printed URL plus `/mcp` at the top of this file.

## Test in the clients

Connect `https://learn-mcp-step-03.sharmeenfatima67.workers.dev/mcp` as a new custom connector (keep the step 2 one separate).

**claude.ai / Claude Desktop**
1. "Create two notes: 'Supplier call' tagged supplier saying Rafiq Traders will deliver 40 cartons on Monday, and 'Karachi Foods' tagged customer, follow-up saying Ali wants a price list on Friday." (expect `create_note` twice, with tags)
2. "List my notes tagged supplier." (expect `list_notes` with `tag`)
3. Attach a note as a resource, if the client offers it: look in the message box's **+** menu under the connector for the notes. Then ask: "What does this note say?" Clients change often, so if there is no such option, use the Inspector below.
4. Run the prompt, if the client offers it: look for the connector's **Summarize notes** prompt in the same menu (or by typing `/`), enter the tag `supplier`, and send. If prompts aren't shown, send "Summarize my notes tagged supplier" instead, and the model uses the tools.

**ChatGPT** (developer mode, custom connector): ChatGPT uses tools; it may not show resources or prompts. Send prompts 1 and 2, then "Summarize my notes tagged customer." (expect `list_notes` then `get_note`).

**MCP Inspector**, for a client that doesn't show resources or prompts yet: run `npx @modelcontextprotocol/inspector`, connect over Streamable HTTP to the `/mcp` URL, then open **Resources** (list and read a note), **Resource Templates**, and **Prompts** (get `summarize_notes` with and without a tag).

**Screenshots** (save in this folder):
- `claude.png`: Claude using a notes tool or the prompt (prompt 4 is best)
- `chatgpt.png`: ChatGPT choosing `list_notes` with the tag (prompt 2)
- Optional: `claude-resource.png` (a note attached as a resource), `inspector-resources.png`, `inspector-prompts.png`

## How clients show resources and prompts (December 2026)

ChatGPT connected and used all four tools, including the `tag` filter. It did not attach a note as a resource: it said it couldn't attach one through the + menu, and it read the note with a tool instead. Asked to run the prompt, it summarized with `list_notes` and `get_note`. Claude also used the tools. It asked permission to list the connector's resources, but no screenshot shows a note attached or the prompt run from its menu. The MCP Inspector shows both working: the `note://{id}` template, reading a note as Markdown, and `summarize_notes` with a tag.

Screenshots: `claude.png` (Claude summarizing through the tools), `chatgpt.png` (ChatGPT summarizing the supplier notes), `inspector-resources.png` (a note read as a resource), `inspector-prompts.png` (the prompt with a tag). More are in `Claude/` and `ChatGPT/`.

## Practice questions

Practice: (1 D, 2 A, 3 B, 4 C, 5 D, 6 A, 7 B, 8 C, 9 D, 10 B, 11 d, 12 B, 13 A, 14 a, 15 A)

## My reflection

- What I learned:
Notes are stored in KV storage, and we can attach a note to the chat
  as a resource, the same way we attach a file, and use it with a prompt.
- What was hard and how I got past it:
 Understanding the MCP Inspector was very hard for me.
- What I will learn next on my own: I want to read about this in detail and understand it properly.
