import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { questionNames } from "../src/sales-queries";
import { callTool, connect, mcp } from "./oauth-flow";

// One signed-in company with its own copy of the sample sales (what `npm run db:seed` does on Neon).
let token = "";

beforeAll(async () => {
  const signedIn = await connect(`sales-${crypto.randomUUID().slice(0, 8)}@example.test`);
  token = signedIn.token;
  const client = new Client({ connectionString: env.DATABASE_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    await client.query("SELECT staging.seed_company($1)", [signedIn.orgId]);
  } finally {
    await client.end();
  }
});

const ask = async (question: string, extra: Record<string, unknown> = {}) => {
  const response = await callTool(token, "answer_business_question", { question, ...extra });
  expect(response.status).toBe(200);
  expect(response.body.result.isError, JSON.stringify(response.body)).toBeFalsy();
  return response.body.result.structuredContent.rows as Record<string, any>[];
};

describe("the three read-only tools", () => {
  it("lists them as read-only, next to the admin tool, with no notes tools left", async () => {
    const tools = (await mcp(token, "tools/list")).body.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
    expect(tools.map((t) => t.name).sort()).toEqual(["answer_business_question", "compare_designs", "describe_schema", "list_company_members"]);
    for (const tool of tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
  });

  it("describe_schema returns the five tables, their keys and this company's row counts", async () => {
    const schema = (await callTool(token, "describe_schema")).body.result.structuredContent;
    expect(schema.tables).toEqual(["customers", "categories", "products", "orders", "order_items"]);
    expect(schema.rowsInYourCompany).toEqual({ customers: 11, categories: 5, products: 10, orders: 147, order_items: 275 });
    const keys = schema.keys.map((k: { definition: string }) => k.definition);
    expect(keys).toContain("PRIMARY KEY (org_id, order_id)");
    expect(keys).toContain("FOREIGN KEY (org_id, customer_id) REFERENCES customers(org_id, customer_id)");
  });

  it("answers all ten named questions", async () => {
    expect(questionNames).toHaveLength(10);
    for (const question of questionNames) expect(Array.isArray(await ask(question)), question).toBe(true);
  });

  it("gives totals that agree with each other", async () => {
    const months = await ask("monthly_revenue");
    expect(months).toHaveLength(12);
    const yearRevenue = months.reduce((sum, m) => sum + m.revenue, 0);
    const [summary] = await ask("average_order_value");
    expect(summary.orders).toBe(147);
    expect(summary.revenue).toBeCloseTo(yearRevenue, 2);
    const byCategory = await ask("revenue_by_category");
    expect(byCategory.reduce((sum, c) => sum + c.revenue, 0)).toBeCloseTo(yearRevenue, 2);
  });

  it("respects the limit and the year", async () => {
    expect(await ask("top_products", { limit: 3 })).toHaveLength(3);
    expect(await ask("monthly_revenue", { year: 2025 })).toEqual([]);
  });

  it("keeps the price at the time of sale (the copy on purpose)", async () => {
    const changes = await ask("price_changes");
    expect(changes).toContainEqual(expect.objectContaining({ product: "Black Tea 450g", catalog_price: 1050, sold_at: 980 }));
  });

  it("refuses a question that isn't on the list (no free SQL)", async () => {
    const response = await callTool(token, "answer_business_question", { question: "SELECT * FROM customers" });
    expect(response.body.result?.isError ?? response.body.error).toBeTruthy();
  });

  it("compare_designs shows the anomalies the flat spreadsheet causes", async () => {
    const cities = (await callTool(token, "compare_designs", { comparison: "customer_cities" })).body.result.structuredContent;
    expect(cities.flat).toEqual([expect.objectContaining({ customer: "Lahore Mart", cities: ["Islamabad", "Lahore"] })]);
    expect(cities.normalized).toEqual([{ customer: "Lahore Mart", city: "Lahore" }]);

    const products = (await callTool(token, "compare_designs", { comparison: "product_names" })).body.result.structuredContent;
    expect(products.normalized).toEqual([{ products: 10 }]);
    expect(products.flatDistinctProductCells).toBeGreaterThan(10);

    const revenue = (await callTool(token, "compare_designs", { comparison: "revenue_by_city" })).body.result.structuredContent;
    expect(revenue.flat.some((r: { rows_it_cannot_add: number }) => r.rows_it_cannot_add > 0)).toBe(true);
  });
});
