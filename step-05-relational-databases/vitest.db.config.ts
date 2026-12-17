import { defineConfig } from "vitest/config";

// Database tests: plain Node with the pg driver, against the throwaway Postgres from global-setup.ts.
// They check the design itself (constraints, keys, anomalies), separately from the Worker tests.
export default defineConfig({
  test: {
    include: ["test/db/**/*.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
  },
});
