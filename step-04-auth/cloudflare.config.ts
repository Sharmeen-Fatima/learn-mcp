import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-04",
    compatibilityDate: "2026-12-12",
    // Better Auth and AsyncLocalStorage use Node.js APIs that this flag provides.
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    workersDev: true,
    env: {
      // Step 4's own notes namespace (learn-mcp-step-04-notes). Earlier steps keep theirs.
      NOTES: bindings.kv({ id: "62e16b802fac47c09f9cea3565cc6344" }),
      // Auth data only: users, sessions, companies, members, OAuth clients (learn-mcp-step-04-auth).
      AUTH_DB: bindings.d1({ id: "76fd1d09-e1ec-4e60-b0c7-96b101b91645", name: "learn-mcp-step-04-auth" }),
      // The Worker's public address. Not a secret: it is the issuer in every token.
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-04.sharmeenfatima67.workers.dev"),
      // BETTER_AUTH_SECRET is a secret: set it with `npx cf workers secrets update BETTER_AUTH_SECRET`.
      BETTER_AUTH_SECRET: bindings.secret(),
    },
  },
});
