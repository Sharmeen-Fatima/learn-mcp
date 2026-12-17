// Every SQL statement the sales tools can run. The model only ever picks a NAME from these lists and,
// for some, a year or a row limit. It never sends SQL. Each query is parameterized ($1, $2 ...) and
// filtered by org_id = $1, the company from the verified token, so a company only ever sees its own rows.

// Anything with a pg-style query() method: a pg Client in the Worker, or in the database tests.
export type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// Totals: line value = quantity × the price at the time of sale (order_items.unit_price).
const lineValue = "oi.quantity * oi.unit_price";

export const questions = {
  monthly_revenue: {
    description: "Revenue and number of orders for each month of the year.",
    uses: ["year"],
    sql: `SELECT to_char(o.order_date, 'YYYY-MM') AS month,
                 count(DISTINCT o.order_id)::int AS orders,
                 round(sum(${lineValue}), 2)::float8 AS revenue
          FROM orders o JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE o.org_id = $1 AND extract(year FROM o.order_date) = $2
          GROUP BY 1 ORDER BY 1`,
  },
  top_products: {
    description: "Best-selling products by revenue, with units sold.",
    uses: ["year", "limit"],
    sql: `SELECT p.name AS product, c.name AS category,
                 sum(oi.quantity)::int AS units,
                 round(sum(${lineValue}), 2)::float8 AS revenue
          FROM order_items oi
          JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
          WHERE oi.org_id = $1 AND extract(year FROM o.order_date) = $2
          GROUP BY p.name, c.name ORDER BY revenue DESC, product LIMIT $3`,
  },
  best_customers: {
    description: "Customers who spent the most, with their city and number of orders.",
    uses: ["year", "limit"],
    sql: `SELECT cu.name AS customer, cu.city,
                 count(DISTINCT o.order_id)::int AS orders,
                 round(sum(${lineValue}), 2)::float8 AS revenue
          FROM orders o
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          JOIN customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
          WHERE o.org_id = $1 AND extract(year FROM o.order_date) = $2
          GROUP BY cu.name, cu.city ORDER BY revenue DESC, customer LIMIT $3`,
  },
  revenue_by_category: {
    description: "Revenue and units for each product category.",
    uses: ["year"],
    sql: `SELECT c.name AS category, sum(oi.quantity)::int AS units,
                 round(sum(${lineValue}), 2)::float8 AS revenue
          FROM order_items oi
          JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
          WHERE oi.org_id = $1 AND extract(year FROM o.order_date) = $2
          GROUP BY c.name ORDER BY revenue DESC`,
  },
  revenue_by_city: {
    description: "Revenue for each customer city.",
    uses: ["year"],
    sql: `SELECT cu.city, count(DISTINCT cu.customer_id)::int AS customers,
                 round(sum(${lineValue}), 2)::float8 AS revenue
          FROM orders o
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          JOIN customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
          WHERE o.org_id = $1 AND extract(year FROM o.order_date) = $2
          GROUP BY cu.city ORDER BY revenue DESC`,
  },
  average_order_value: {
    description: "Number of orders, total revenue and the average order value for the year.",
    uses: ["year"],
    sql: `SELECT count(*)::int AS orders,
                 round(sum(total), 2)::float8 AS revenue,
                 round(avg(total), 2)::float8 AS average_order_value
          FROM (SELECT o.order_id, sum(${lineValue}) AS total
                FROM orders o JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
                WHERE o.org_id = $1 AND extract(year FROM o.order_date) = $2
                GROUP BY o.order_id) AS per_order`,
  },
  largest_orders: {
    description: "The biggest orders by value, with customer and date.",
    uses: ["year", "limit"],
    sql: `SELECT o.order_no, o.order_date::text AS date, cu.name AS customer,
                 count(*)::int AS lines,
                 round(sum(${lineValue}), 2)::float8 AS value
          FROM orders o
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          JOIN customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
          WHERE o.org_id = $1 AND extract(year FROM o.order_date) = $2
          GROUP BY o.order_no, o.order_date, cu.name ORDER BY value DESC, o.order_no LIMIT $3`,
  },
  repeat_customers: {
    description: "Customers who ordered more than once, and how often.",
    uses: ["year"],
    sql: `SELECT cu.name AS customer, cu.city, count(*)::int AS orders,
                 min(o.order_date)::text AS first_order, max(o.order_date)::text AS last_order
          FROM orders o JOIN customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
          WHERE o.org_id = $1 AND extract(year FROM o.order_date) = $2
          GROUP BY cu.name, cu.city HAVING count(*) > 1 ORDER BY orders DESC, customer`,
  },
  products_never_sold: {
    description: "Products in the catalog that had no sales in the year.",
    uses: ["year"],
    sql: `SELECT p.name AS product, c.name AS category, p.list_price::float8 AS list_price
          FROM products p JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
          WHERE p.org_id = $1 AND NOT EXISTS (
            SELECT 1 FROM order_items oi JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
            WHERE oi.org_id = p.org_id AND oi.product_id = p.product_id AND extract(year FROM o.order_date) = $2)
          ORDER BY p.name`,
  },
  price_changes: {
    description: "Products sold at a price different from today's catalog price (the price kept on each order line).",
    uses: ["year"],
    sql: `SELECT p.name AS product, p.list_price::float8 AS catalog_price,
                 oi.unit_price::float8 AS sold_at, count(*)::int AS order_lines,
                 min(o.order_date)::text AS first_sale, max(o.order_date)::text AS last_sale
          FROM order_items oi
          JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          WHERE oi.org_id = $1 AND extract(year FROM o.order_date) = $2 AND oi.unit_price <> p.list_price
          GROUP BY p.name, p.list_price, oi.unit_price ORDER BY p.name, sold_at`,
  },
} as const;

export type QuestionName = keyof typeof questions;
export const questionNames = Object.keys(questions) as [QuestionName, ...QuestionName[]];

export async function answerQuestion(db: Queryable, orgId: string, name: QuestionName, year: number, limit: number) {
  const question = questions[name];
  const values: unknown[] = [orgId];
  if (question.uses.includes("year" as never)) values.push(year);
  if (question.uses.includes("limit" as never)) values.push(limit);
  const { rows } = await db.query(question.sql, values);
  return rows;
}

// Questions asked of both designs, to show what the flat spreadsheet gets wrong.
export const comparisons = {
  customer_cities: {
    description: "Which city each customer is in. The flat sheet stores the city on every row, so one typo gives a customer two cities.",
    flat: `SELECT customer_name AS customer, array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities,
                  count(*)::int AS rows
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY customer_name HAVING count(DISTINCT customer_city) > 1 ORDER BY customer`,
    normalized: `SELECT name AS customer, city FROM customers
                 WHERE org_id = $1 AND name IN (
                   SELECT customer_name FROM staging.flat_sales WHERE org_id = $1
                   GROUP BY customer_name HAVING count(DISTINCT customer_city) > 1)
                 ORDER BY customer`,
  },
  product_names: {
    description: "How many different products there are. The flat sheet has extra 'products': a second spelling, and cells holding several products.",
    flat: `SELECT product_names AS product_cell, count(*)::int AS rows
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY product_names
           HAVING product_names LIKE '%;%' OR product_names IN (SELECT alias FROM staging.product_aliases)
           ORDER BY product_cell`,
    normalized: `SELECT count(*)::int AS products FROM products WHERE org_id = $1`,
    flatCount: `SELECT count(DISTINCT product_names)::int AS products FROM staging.flat_sales WHERE org_id = $1`,
  },
  revenue_by_city: {
    description: "Revenue per city. The flat sheet can't add up rows whose price cell holds several numbers, and it files one Lahore order under Islamabad.",
    flat: `SELECT customer_city AS city,
                  round(sum(CASE WHEN unit_prices NOT LIKE '%;%' THEN unit_prices::numeric * quantities::int END), 2)::float8 AS revenue_it_can_add,
                  count(*) FILTER (WHERE unit_prices LIKE '%;%')::int AS rows_it_cannot_add
           FROM staging.flat_sales WHERE org_id = $1
           GROUP BY customer_city ORDER BY revenue_it_can_add DESC NULLS LAST`,
    normalized: questions.revenue_by_city.sql.replace("AND extract(year FROM o.order_date) = $2", ""),
  },
} as const;

export type ComparisonName = keyof typeof comparisons;
export const comparisonNames = Object.keys(comparisons) as [ComparisonName, ...ComparisonName[]];

export async function compareDesigns(db: Queryable, orgId: string, name: ComparisonName) {
  const comparison = comparisons[name];
  const flat = (await db.query(comparison.flat, [orgId])).rows;
  const normalized = (await db.query(comparison.normalized, [orgId])).rows;
  const extra = "flatCount" in comparison ? (await db.query(comparison.flatCount, [orgId])).rows[0] : undefined;
  return { flat, normalized, ...(extra ? { flatDistinctProductCells: extra.products } : {}) };
}

// The schema itself: tables, columns and keys, read from Postgres's own catalog.
export const schemaTables = ["customers", "categories", "products", "orders", "order_items"] as const;

export async function describeSchema(db: Queryable, orgId: string) {
  const columns = (await db.query(
    `SELECT table_name AS table, column_name AS column, data_type AS type, is_nullable = 'YES' AS nullable
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = ANY($1)
     ORDER BY array_position($1, table_name::text), ordinal_position`,
    [schemaTables],
  )).rows;
  const keys = (await db.query(
    `SELECT rel.relname AS table, con.conname AS name,
            CASE con.contype WHEN 'p' THEN 'primary key' WHEN 'f' THEN 'foreign key' WHEN 'u' THEN 'unique' ELSE 'check' END AS kind,
            pg_get_constraintdef(con.oid) AS definition
     FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid JOIN pg_namespace ns ON ns.oid = rel.relnamespace
     WHERE ns.nspname = 'public' AND rel.relname = ANY($1)
     ORDER BY array_position($1, rel.relname::text), con.contype, con.conname`,
    [schemaTables],
  )).rows;
  const counts = (await db.query(
    `SELECT (SELECT count(*) FROM customers WHERE org_id = $1)::int AS customers,
            (SELECT count(*) FROM categories WHERE org_id = $1)::int AS categories,
            (SELECT count(*) FROM products WHERE org_id = $1)::int AS products,
            (SELECT count(*) FROM orders WHERE org_id = $1)::int AS orders,
            (SELECT count(*) FROM order_items WHERE org_id = $1)::int AS order_items`,
    [orgId],
  )).rows[0];
  return { tables: schemaTables, columns, keys, rowsInYourCompany: counts };
}
