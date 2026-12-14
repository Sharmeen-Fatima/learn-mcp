import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// config: true reads cloudflare.config.ts, so the tests use the same bindings as the Worker.
// Test-only values: the D1 migrations to apply, a throwaway secret, and a test URL as the issuer.
const migrations = await readD1Migrations("migrations");

export default defineConfig({
  plugins: [cloudflareTest({
    config: true,
    miniflare: {
      bindings: {
        TEST_MIGRATIONS: migrations,
        BETTER_AUTH_SECRET: "test-only-secret-not-used-anywhere-else-0123456789",
        BETTER_AUTH_URL: "https://worker.test",
      },
    },
  })],
  test: { setupFiles: ["./test/apply-migrations.ts"] },
});
