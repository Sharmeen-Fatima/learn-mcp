// Starts a real Postgres for the test run (not a mock: a mock can't catch a wrong SQL statement),
// applies db/migrations with the same runner you use on Neon, and stops it afterwards.
// The Worker tests and the database tests both connect to it at testDatabaseUrl.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { testDatabasePort, testDatabaseUrl } from "./test-database";

export default async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "learn-mcp-step05-pg-"));
  const db = new EmbeddedPostgres({
    databaseDir: dir,
    user: "postgres",
    password: "test-only",
    port: testDatabasePort,
    persistent: false,
    // Postgres refuses to run as root (some CI machines); this runs it as a "postgres" user instead.
    createPostgresUser: process.getuid?.() === 0,
    onLog: () => {},
    onError: () => {},
  });
  await db.initialise();
  await db.start();
  execFileSync(process.execPath, ["scripts/migrate.mjs"], { env: { ...process.env, DATABASE_URL: testDatabaseUrl }, stdio: "ignore" });
  return async () => {
    await db.stop();
    rmSync(dir, { recursive: true, force: true });
  };
}
