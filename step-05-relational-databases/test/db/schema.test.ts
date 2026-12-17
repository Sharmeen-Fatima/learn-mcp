import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test-database";

const client = new pg.Client({ connectionString: testDatabaseUrl });
client.on("error", () => {});
beforeAll(() => client.connect());
afterAll(() => client.end());

const one = async (sql: string, values: unknown[] = []) => (await client.query(sql, values)).rows[0];

// Runs a statement inside a transaction that is always rolled back, so tests never change the data.
async function attempt(sql: string, values: unknown[] = []) {
  await client.query("BEGIN");
  try {
    await client.query(sql, values);
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "error";
  } finally {
    await client.query("ROLLBACK");
  }
}

describe("migrations", () => {
  it("ran every file once, in order", async () => {
    const { rows } = await client.query("SELECT name FROM schema_migrations ORDER BY name");
    expect(rows.map((r) => r.name)).toEqual([
      "0001_staging_flat_sales.sql",
      "0002_first_normal_form.sql",
      "0003_second_and_third_normal_form.sql",
    ]);
  });

  it("loaded the demo company: 251 spreadsheet rows become 275 order lines", async () => {
    expect(await one("SELECT count(*)::int AS n FROM staging.flat_sales WHERE org_id = 'demo'")).toEqual({ n: 251 });
    expect(await one("SELECT count(*)::int AS n FROM order_items WHERE org_id = 'demo'")).toEqual({ n: 275 });
  });

  it("loses no money on the way: the 1NF lines and the normalized tables add up to the same total", async () => {
    const flat = await one("SELECT sum(unit_price * quantity)::float8 AS total FROM staging.sales_1nf WHERE org_id = 'demo'");
    const normalized = await one("SELECT sum(unit_price * quantity)::float8 AS total FROM order_items WHERE org_id = 'demo'");
    expect(normalized.total).toBe(flat.total);
  });
});

describe("the flat spreadsheet's anomalies", () => {
  it("update anomaly: one customer has two cities, because the city is repeated on every row", async () => {
    const row = await one(
      "SELECT array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities FROM staging.flat_sales WHERE org_id = 'demo' AND customer_name = 'Lahore Mart'",
    );
    expect(row.cities).toEqual(["Islamabad", "Lahore"]);
  });

  it("insert anomaly: a new product can't be added until someone orders it", async () => {
    const code = await attempt(
      "INSERT INTO staging.flat_sales (org_id, product_names, categories, unit_prices, quantities) VALUES ('demo', 'Honey 500g', 'Grocery', '850', '0')",
    );
    expect(code).toBe("23502"); // not_null_violation: order_no, order_date and the customer are required
  });

  it("delete anomaly: deleting Quetta Dry Fruits' only order erases the customer from the sheet", async () => {
    await client.query("BEGIN");
    try {
      await client.query("DELETE FROM staging.flat_sales WHERE org_id = 'demo' AND order_no = (SELECT order_no FROM staging.flat_sales WHERE customer_name = 'Quetta Dry Fruits' AND org_id = 'demo' LIMIT 1)");
      expect(await one("SELECT count(*)::int AS n FROM staging.flat_sales WHERE org_id = 'demo' AND customer_name = 'Quetta Dry Fruits'")).toEqual({ n: 0 });
    } finally {
      await client.query("ROLLBACK");
    }
    // In the normalized design the customer is its own row and survives without orders.
    expect(await one("SELECT city FROM customers WHERE org_id = 'demo' AND name = 'Quetta Dry Fruits'")).toEqual({ city: "Quetta" });
  });
});

describe("constraints enforce the rules", () => {
  it("rejects a quantity of zero and a negative price", async () => {
    const line = await one("SELECT order_id, product_id FROM order_items WHERE org_id = 'demo' LIMIT 1");
    expect(await attempt("INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) VALUES ('demo', $1, 99, $2, 0, 10)", [line.order_id, line.product_id])).toBe("23514");
    expect(await attempt("INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) VALUES ('demo', $1, 99, $2, 1, -5)", [line.order_id, line.product_id])).toBe("23514");
  });

  it("allows one customer per email inside a company, but the same email in another company", async () => {
    expect(await attempt("INSERT INTO customers (org_id, name, email, city) VALUES ('demo', 'Copy', 'buying@lahoremart.example', 'Lahore')")).toBe("23505");
    expect(await attempt("INSERT INTO customers (org_id, name, email, city) VALUES ('other-co', 'Lahore Mart', 'buying@lahoremart.example', 'Lahore')")).toBeNull();
  });

  it("makes it impossible for a row to point at another company's row", async () => {
    // Company "other-co" tries to sell the demo company's product and bill the demo company's customer.
    const product = await one("SELECT product_id FROM products WHERE org_id = 'demo' LIMIT 1");
    const customer = await one("SELECT customer_id FROM customers WHERE org_id = 'demo' LIMIT 1");
    expect(await attempt("INSERT INTO orders (org_id, order_no, customer_id, order_date) VALUES ('other-co', 'X-1', $1, '2026-01-01')", [customer.customer_id])).toBe("23503");
    const demoOrder = await one("SELECT order_id FROM orders WHERE org_id = 'demo' LIMIT 1");
    expect(await attempt("INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) VALUES ('other-co', $1, 1, $2, 1, 1)", [demoOrder.order_id, product.product_id])).toBe("23503");
  });

  it("refuses a product in a category that doesn't exist", async () => {
    expect(await attempt("INSERT INTO products (org_id, category_id, name, list_price) VALUES ('demo', 999999, 'Ghost', 1)")).toBe("23503");
  });
});

describe("the seed", () => {
  it("gives a company its own copy, and running it twice changes nothing", async () => {
    await client.query("SELECT staging.seed_company('seed-test-co')");
    await client.query("SELECT staging.seed_company('seed-test-co')");
    expect(await one("SELECT count(*)::int AS orders FROM orders WHERE org_id = 'seed-test-co'")).toEqual({ orders: 147 });
    expect(await one("SELECT count(*)::int AS rows FROM staging.flat_sales WHERE org_id = 'seed-test-co'")).toEqual({ rows: 251 });
  });
});
