Live MCP URL — https://learn-mcp-step-04.sharmeenfatima67.workers.dev/mcp

# Step 04 — Sign-in, companies and roles

The notes server from steps 2 and 3, now behind sign-in. Every user belongs to a company with a role (`admin` or `member`). Each user sees only their own notes, inside the company they chose when they connected. A new admin-only tool, `list_company_members`, shows the role check at work.

Defence video: (add your link here: an unlisted YouTube, Loom or Google Drive link anyone can open)

## The ideas in simple words

**Sign-in (authentication) answers "who is calling?"** Before step 4, anyone with the URL could read and delete every note. Now the server refuses any request without a valid **access token**. A token is like a signed visitor pass: our server issues it after you sign in, and it says "this is user X, working in company Y, for this server, until this time". The server signs it with a private key and checks that signature on every request, so nobody can change what it says. Changing even one letter breaks the signature (there is a test for that).

**A company (tenant) answers "whose data is this?"** Stockroom sells to companies. Each customer company is a **tenant**. One server serves many companies, and one company must never see another's people or notes. A user can belong to several companies. When you connect, you **choose one**, and that company goes inside the token.

**A role answers "what may this person do?"** Inside a company you are an `admin` or a `member`. Whoever creates a company is its admin. A role is not stored in the token: the server **looks it up in the database on every request**. So if an admin removes someone or changes their role, it applies on that person's very next request, even though their token is still valid (there is a test for that too).

**Authorization is the rule check after sign-in.** Sign-in proves who you are. Authorization decides what you may do: your own notes only, and the members list only if you are an admin.

## What happens when you connect the server to Claude or ChatGPT

1. The client calls `/mcp` with no token. The server answers **401** with a header pointing to `/.well-known/oauth-protected-resource/mcp`.
2. That document says who issues tokens for this server: our own auth server at `/api/auth`. The client reads `/.well-known/oauth-authorization-server/api/auth` to find the sign-in and token addresses.
3. The client identifies itself:
   - **ChatGPT** uses a **Client ID Metadata Document (CIMD)**. Its client ID is a URL (`https://chatgpt.com/oauth/client.json`), and our server fetches that URL to read its name and allowed return addresses.
   - **Dynamic Client Registration (DCR)** is kept on only as the fallback the spec still allows. A client without CIMD registers itself and gets an ID.
   - Claude supports both. Which one it used shows in the `oauthClient` table after you connect (see Checks below).
4. The client opens our **sign-in page** (`/login`). You sign in, or create an account. Creating an account also creates **your personal company**, with you as its **admin**.
5. The **choose-a-company page** (`/select-company`) lists your companies. You pick one, and that becomes the company for this connection.
6. The **consent page** (`/consent`) asks whether to allow the app. You click Allow.
7. The client receives a one-time code and swaps it for an access token, with PKCE (a secret only the client that started the flow knows). The token contains `sub` (your user ID), `org` (the company you chose), `aud` (this `/mcp` URL), `iss` (our auth server) and an expiry time.
8. From then on, every `/mcp` request carries `Authorization: Bearer <token>`. The server checks the signature, issuer, audience and expiry, then looks up your role. Only then does any tool run.

## How the company scopes the notes (the tenant-isolation decision)

Every note is stored in Workers KV under a key that starts with the company and the user:

```
org:<orgId>:user:<userId>:note:<noteId>
```

- **Where `orgId` and `userId` come from:** only from the **verified token** (`src/tenant.ts`), never from a tool argument. No tool even has an `org` or `user` input, so the model can't ask for someone else's company.
- **What stops another company's data from coming back:** every read, list, create and delete builds its key from that prefix (`noteStoreFor()` in `src/notes-tools.ts`), and listing reads only that prefix. Another company's note simply isn't under your prefix. Asking for its ID gives the same "not found" as a note that never existed, so you can't even learn that it exists.
- **Which tests prove it** (`test/auth.test.ts`):
  - "never lets a user from another company read, list, attach or delete a note"
  - "keeps notes per user even inside the same company"
  - "stores every note under org:…:user:…:note:…"
  - "answers 401 to a made-up or tampered token", which shows a forged `org` claim is rejected

## What was built, file by file

| File | What it does |
| --- | --- |
| `src/auth-options.ts` | All Better Auth settings: email and password, the organization plugin (companies and roles), `jwt()` (signs tokens and publishes the public keys), `mcp()` (the OAuth server, bound to our `/mcp` URL), `cimd()` (client IDs as URLs), DCR fallback, the choose-a-company step, and putting the company in the token as `org` |
| `src/auth.ts` | Creates Better Auth with D1 and the secret. On sign-up, it creates a personal company. `findMembership()` reads your role from D1 |
| `src/tenant.ts` | Turns a verified token into `{ userId, orgId, role }`. A token without a user or company gives **401**, and a user who is no longer a member gives **403** |
| `src/index.ts` | Routes: discovery documents, `/api/auth/*`, the three pages, and `/mcp` behind `requireMcpAuth`. It builds a fresh MCP server per request for that one tenant |
| `src/notes-tools.ts`, `src/notes-resources.ts` | Same tools and resources as step 3, but every key goes through the user's own prefix |
| `src/members-tool.ts` | `list_company_members`. Admins get the list. Members get "403 Forbidden: only company admins can list members" |
| `src/pages.ts` | The sign-in, choose-a-company and consent pages |
| `src/cimd-fetch.ts` | Fetches a client's metadata document safely |
| `migrations/0001_better_auth.sql` | The D1 tables, generated with `npx auth generate --config auth.cli.ts` (`auth.cli.ts` shares the plugin list) |

**Why D1 for auth but KV for notes?** Auth data is relational: users, sessions, companies, members and clients point at each other, and sign-in must see a new account immediately. D1 (SQLite) fits that. Notes are simple key-to-value records found by key prefix, so KV still fits them, and the step asked to keep them there.

## Security choices (the security review)

| Area | What we did |
| --- | --- |
| Token check | `requireMcpAuth` checks the signature against our published keys, the issuer, the **audience** (it must be this `/mcp` URL, so a token made for another server is refused) and expiry. Tests: no token, a junk token, a tampered token |
| Company and role | The company comes only from the token. The role is read from D1 on every request. A removed member gets 403 at once (tested) |
| Redirect URIs | A code is only ever sent to a return address the client registered or published in its CIMD document, and it must match exactly. PKCE (S256) is required |
| CIMD fetcher | HTTPS only. It refuses redirects (301, 302, 303, 307, 308) so a document can't send us somewhere else, and lets 304 through for cache checks. It has a 5-second timeout and a 64 KB limit, and Cloudflare itself blocks fetches to private addresses. There is a test for each case |
| Login query | The sign-in, company and consent pages send back a **signed** query. A changed query is refused (tested) |
| Pages | A strict Content-Security-Policy: only our own nonce-tagged script runs, nothing can call another origin, and `frame-ancestors 'none'` plus `X-Frame-Options: DENY` stop anyone hiding the Allow button inside their site. Names are inserted with `textContent`, never as HTML |
| Secrets | `BETTER_AUTH_SECRET` is a Worker secret set from your terminal. It is never in code, git or chat. `.dev.vars` is in `.gitignore`, and only `.dev.vars.example` is committed |
| CORS and cookies | `/mcp` uses bearer tokens, not cookies, so another site can't ride on your session. The auth API only accepts cookie requests from our own origin (`trustedOrigins`) |
| Passwords | At least 10 characters, hashed by Better Auth. Email verification is off, because this step uses fictional test accounts only |
| Known limits | Open DCR lets anyone register a client, so the consent page names the app and you must still sign in and allow. Better Auth's built-in rate limit is per Worker copy |

## Older protocol kept working

Claude and ChatGPT still connect with the 2025 version of MCP (the Inspector showed 2025-11-25 in step 3). Better Auth's guide suggests rejecting it, but we keep it allowed, because it is what the clients use today. The same token check protects both versions (tested: "keeps working for clients on the older 2025 protocol").

## SSO and Enterprise-Managed Authorization (explained, not built)

- **Single sign-on (SSO):** a company connects its own identity provider (Okta, Microsoft Entra) through OIDC or SAML, and its staff sign in with their work accounts instead of a Stockroom password. SSO only proves *who* they are. Our server still decides *what* they may do (company and role). With Better Auth it would be the `@better-auth/sso` plugin, which adds a "sign in with your company" path to our login page. Everything after sign-in stays the same. It needs a test identity provider account, so it wasn't built in this step.
- **Enterprise-Managed Authorization:** no person clicks Allow. The company's identity provider gives the AI app a pass called an **ID-JAG**, and our auth server swaps it for a normal access token. To accept one, our server would have to:
  1. Check it against the identity provider's published keys, issuer, audience (us) and expiry.
  2. Map its subject (and email, for existing accounts) to a user and a company.
  3. Issue our own token, the same kind we issue today.

  So an admin decides once which employees may use the server. Better Auth 1.7.30 does not support ID-JAG, so it wasn't built.

## Defence video: talking points (say them in your own words, don't read)

Defence video: https://youtu.be/Vge9kSt0cxk?si=IXKo_K1kvLX9g94L
1. **It works:** show Claude connecting, signing in, choosing your company, then creating and listing a note. Under a minute.
2. **One tool, end to end** (`list_notes`): input schema → `requireMcpAuth` verifies the token → `tenantFromClaims` reads `sub` and `org` and looks up your role → `noteStoreFor(orgId, userId)` builds the prefix → `listSummaries` lists only that prefix → the summaries go back as text and `structuredContent`.
3. **One tenant-isolation decision:** the KV key prefix `org:<orgId>:user:<userId>:`. The company comes from the token, never from tool input, and the test "never lets a user from another company…" proves it.
4. **One change you made:** something Claude proposed that you changed, refused or fixed, and why. Pick a real one from your own work.

## Local checks (done)

- `npm run typecheck`: passes.
- `npm test`: **32 tests pass**:
  - Step 3's 12, now run as a signed-in user.
  - Auth: 401 without a token, junk token, tampered token, discovery documents, token holds user and company, older protocol.
  - Isolation: across companies, inside one company, and the key format.
  - Roles: admin vs member, and a removed member locked out.
  - CIMD fetcher: the 5 redirect codes, 304, a normal document, http and size.
  - The real login-page path, and a rejected tampered login query.
- `npx cf build`: builds. `cf dev`: the bundled Worker starts (no `ZodLazy` error), sign-up creates the personal company, `/mcp` answers 401 with discovery info.

## Deploy (run by me, in `step-04-auth\`)

1. `npx cf kv namespaces create --title learn-mcp-step-04-notes` and `npx cf d1 create --name learn-mcp-step-04-auth`, with both IDs put in `cloudflare.config.ts`.
2. `npx cf d1 migrations apply <D1 ID>`, which creates the auth tables in the live database.
3. `npx cf deploy --secrets-file <a temporary file outside the repo>`, which sets `BETTER_AUTH_SECRET` from a random value. The file was deleted straight after.

**What went wrong, and what I learned from it:** the first deploy ran before the migration, so the tables didn't exist. Every auth route failed with Cloudflare error 1101 ("Worker threw exception"), while `/login` and the 401 still worked, because they don't touch the database. Better Auth checks its tables the first time it is used and **remembers the result** for as long as that copy of the Worker runs. So even after the migration was applied, the old copies kept failing until a redeploy replaced them. Lesson: apply D1 migrations **before** deploying, and redeploy after a schema change.

## Live checks (14 December 2026)

Against `https://learn-mcp-step-04.sharmeenfatima67.workers.dev`:
- `/.well-known/oauth-protected-resource/mcp` returns **200**, naming this `/mcp` as the resource and `/api/auth` as its authorization server.
- `/.well-known/oauth-authorization-server/api/auth` returns **200**, with `client_id_metadata_document_supported: true` and the `notes` scope.
- `POST /mcp` with no token returns **401**, with `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp"`.
- A fictional sign-up returns **200**, and its personal company was created (`organization/list` shows "Live Check's company").
- A client registered through DCR is sent to `/login` when it starts the sign-in flow while signed out.

## Checks after deploy

- Which client registration each app used: `npx cf d1 query <D1 ID> --sql "SELECT name, clientId FROM oauthClient"`. A `clientId` that is a URL means CIMD; a random string means DCR.

## Test in the clients

Connect `https://learn-mcp-step-04.sharmeenfatima67.workers.dev/mcp` as a new custom connector in claude.ai and in ChatGPT. You'll be sent to our sign-in page.

1. Create an account (fictional email, password of 10+ characters), choose your company, click Allow.
2. "Create a note titled 'Supplier call' tagged supplier saying Rafiq Traders will deliver 40 cartons on Monday." (expect `create_note`)
3. "List my notes." (expect only your notes)
4. "List my company's members." (you are admin, so you see yourself)
5. In ChatGPT, sign up with a **different** email. "List my notes." should show none of the Claude account's notes: that is tenant isolation you can see.

**Screenshots** (save in this folder, crop anything private):
- `claude.png`: Claude after sign-in, using your own notes
- `chatgpt.png`: ChatGPT after sign-in, using its own notes
- Optional: `claude-signin.png` (the sign-in or choose-a-company page), `chatgpt-isolation.png` (prompt 5)

## Practice questions

Practice: (1 B, 2 C, 3 D, 4 A, 5 B, 6 C, 7 A, 8 D, 9 D, 10 A, 11 B, 12 D, 13 C, 14 B, 15 A)

## My reflection

- What I learned:
I learned key prefixes again, and that the server generates the token.
- What was hard and how I got past it:
The migration had not run, so the tables were not created. I ran the migration and then redeployed.
- What I will learn next on my own:
Inshallah, I will build it completely on my own.
