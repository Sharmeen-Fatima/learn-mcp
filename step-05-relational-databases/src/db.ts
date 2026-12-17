import { env } from "cloudflare:workers";
import { Client } from "pg";

// Opens one Neon connection for one tool call, then closes it. The connection string is the
// DATABASE_URL Worker secret (a Neon branch's pooled URL), never in code or git. Step 6 moves this
// to Hyperdrive, which keeps connections warm between requests.
export async function withDb<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: env.DATABASE_URL });
  // A dropped connection emits "error" on the client. Without a listener that becomes an unhandled
  // error that crashes the request; with one it is logged, and the tool call fails cleanly.
  // Closing the socket on purpose also emits "error" in Workers, so errors after `closing` are ignored.
  let closing = false;
  client.on("error", (error) => {
    if (!closing) console.error("Neon connection error:", error.message);
  });
  await client.connect();
  try {
    return await work(client);
  } finally {
    closing = true;
    await client.end().catch(() => {});
  }
}
