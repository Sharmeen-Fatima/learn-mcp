import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// Converted from step 2's wrangler.jsonc with cf migrate, then switched to the typed entrypoint import.
export default defineConfig({
  worker: {
    name: "learn-mcp-step-03",
    compatibilityDate: "2026-12-11",
    entrypoint,
    workersDev: true,
    env: {
      // Step 3's own namespace (learn-mcp-step-03-notes). Step 2 keeps its own.
      NOTES: bindings.kv({ id: "ce0875b35169409fb0d97cef8293df4a" }),
    },
  },
});
