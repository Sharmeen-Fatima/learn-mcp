import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-05",
    compatibilityDate: "2026-12-14",
    // Better Auth and AsyncLocalStorage use Node.js APIs that this flag provides.
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    workersDev: true,
    env: {
      // Auth data only: users, sessions, companies, members, OAuth clients (learn-mcp-step-05-auth).
      AUTH_DB: bindings.d1({ id: "04f1186e-cddb-4564-8ecf-5e2ba21203f6", name: "learn-mcp-step-05-auth" }),
      // The Worker's public address. Not a secret: it is the issuer in every token.
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-05.sharmeenfatima67.workers.dev"),
      // BETTER_AUTH_SECRET is a secret: set it with `npx cf workers secrets update BETTER_AUTH_SECRET`.
      BETTER_AUTH_SECRET: bindings.secret(),
      // The Neon step-05 branch's pooled connection string. A secret: never in code, git or chat.
      DATABASE_URL: bindings.secret(),
    },
  },
});
