import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// config: true makes the tests read cloudflare.config.ts, so they run with the same bindings as the Worker.
export default defineConfig({
  plugins: [cloudflareTest({ config: true })],
});
