import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { testDatabaseUrl } from "./test/test-database";

// config: true reads cloudflare.config.ts, so the tests use the same bindings as the Worker.
// Test-only values: the D1 migrations to apply, a throwaway secret, a test URL as the issuer, and
// the throwaway Postgres that global-setup.ts starts for the run.
const migrations = await readD1Migrations("migrations");

export default defineConfig({
  plugins: [cloudflareTest({
    config: true,
    miniflare: {
      bindings: {
        TEST_MIGRATIONS: migrations,
        BETTER_AUTH_SECRET: "test-only-secret-not-used-anywhere-else-0123456789",
        BETTER_AUTH_URL: "https://worker.test",
        DATABASE_URL: testDatabaseUrl,
      },
    },
  })],
  test: {
    // test/db runs separately in plain Node (vitest.db.config.ts).
    exclude: ["test/db/**", "node_modules/**"],
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
