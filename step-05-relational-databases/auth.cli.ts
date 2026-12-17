// Used only by `npx auth generate` to write the D1 schema. It shares the plugin list with the Worker
// (src/auth-options.ts) and uses an in-memory SQLite database so the CLI knows the SQL dialect.
import { betterAuth } from "better-auth";
import { DatabaseSync } from "node:sqlite";
import { authOptions } from "./src/auth-options";

export const auth = betterAuth(authOptions({
  baseURL: "https://learn-mcp-step-05.sharmeenfatima67.workers.dev",
  secret: "schema-generation-only-not-a-real-secret-000000",
  database: new DatabaseSync(":memory:"),
  onUserCreated: async () => {},
  isMember: async () => false,
}));
