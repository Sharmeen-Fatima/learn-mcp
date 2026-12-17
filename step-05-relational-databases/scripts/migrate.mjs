// Applies db/migrations/*.sql in number order, each once. Which ones ran is recorded in the
// schema_migrations table, so running this again only applies new files.
// The connection string comes from an env file that git ignores, never from the command line:
//   npm run db:migrate          -> .dev.vars      (your dev branch)
//   npm run db:migrate:step-05  -> .env.step-05   (the step-05 branch the deployed server uses)
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Put it in .dev.vars (dev branch) or .env.step-05 (step-05 branch).");
  process.exit(1);
}

const dir = new URL("../db/migrations/", import.meta.url);
const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

const client = new pg.Client({ connectionString: url });
client.on("error", (error) => console.error("Database connection error:", error.message));
await client.connect();
try {
  // One runner at a time: a second run waits here instead of applying the same file twice.
  await client.query("SELECT pg_advisory_lock(5050505)");
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  const host = new URL(url).hostname;
  console.log(`Database host: ${host}`);
  for (const file of files) {
    if (done.has(file)) {
      console.log(`  already applied  ${file}`);
      continue;
    }
    const sql = await readFile(new URL(file, dir), "utf8");
    // Each file runs in one transaction: it applies completely or not at all.
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`  applied          ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`${file} failed and was rolled back: ${error.message}`);
    }
  }
  console.log("Migrations are up to date.");
} finally {
  await client.end();
}
