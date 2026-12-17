// Copies the demo company's sample sales into your own company, so your signed-in account sees data.
// Usage: npm run db:seed -- <your company ID>
// The company ID is not a secret: it is the organization ID from the sign-in database (D1).
import pg from "pg";

const orgId = process.argv[2];
if (!orgId || !/^[A-Za-z0-9_-]{8,64}$/.test(orgId)) {
  console.error("Give your company ID: npm run db:seed -- <company ID>");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Put the step-05 branch's connection string in .env.step-05.");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
client.on("error", (error) => console.error("Database connection error:", error.message));
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT staging.seed_company($1)", [orgId]);
  await client.query("COMMIT");
  const { rows } = await client.query(
    "SELECT (SELECT count(*) FROM customers WHERE org_id = $1) AS customers, (SELECT count(*) FROM orders WHERE org_id = $1) AS orders, (SELECT count(*) FROM order_items WHERE org_id = $1) AS lines",
    [orgId],
  );
  console.log(`Your company now has ${rows[0].customers} customers, ${rows[0].orders} orders and ${rows[0].lines} order lines.`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
