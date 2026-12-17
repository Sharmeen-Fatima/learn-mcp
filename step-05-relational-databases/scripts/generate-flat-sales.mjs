// Writes db/migrations/0001_staging_flat_sales.sql: a year (2026) of fictional Stockroom sales as one flat
// "spreadsheet", one row per order line, the way a customer's export really arrives.
// Deterministic (fixed seed), so the migration file never changes when this script is re-run.
// Run: node scripts/generate-flat-sales.mjs
import { writeFileSync } from "node:fs";

let seed = 20260101;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (list) => list[Math.floor(rand() * list.length)];

// Fictional customers (shops that buy from Stockroom's customer, a wholesaler).
const customers = [
  { name: "Karachi Foods", email: "orders@karachifoods.example", city: "Karachi" },
  { name: "Lahore Mart", email: "buying@lahoremart.example", city: "Lahore" },
  { name: "Clifton Grocers", email: "hello@cliftongrocers.example", city: "Karachi" },
  { name: "Faisal Traders", email: "faisal@faisaltraders.example", city: "Faisalabad" },
  { name: "Margalla Store", email: "store@margalla.example", city: "Islamabad" },
  { name: "Multan Kiryana", email: "info@multankiryana.example", city: "Multan" },
  { name: "Peshawar Bazaar", email: "orders@peshawarbazaar.example", city: "Peshawar" },
  { name: "Hyderabad Superstore", email: "supply@hydsuper.example", city: "Hyderabad" },
  { name: "Gulberg Pantry", email: "pantry@gulberg.example", city: "Lahore" },
  { name: "Saddar Wholesale", email: "saddar@wholesale.example", city: "Rawalpindi" },
];
// Only one order all year: deleting it would erase the customer (the delete anomaly).
const oneTimeCustomer = { name: "Quetta Dry Fruits", email: "sales@quettadryfruits.example", city: "Quetta" };

const products = [
  { name: "Basmati Rice 5kg", category: "Grains", price: 1450 },
  { name: "Wheat Flour 10kg", category: "Grains", price: 1350 },
  { name: "Sugar 1kg", category: "Grocery", price: 160 },
  { name: "Salt 800g", category: "Grocery", price: 60 },
  { name: "Cooking Oil 5L", category: "Oils", price: 2950 },
  { name: "Desi Ghee 1kg", category: "Oils", price: 2400 },
  { name: "Black Tea 450g", category: "Beverages", price: 980 },
  { name: "Mango Juice 1L", category: "Beverages", price: 320 },
  { name: "Red Lentils 1kg", category: "Pulses", price: 390 },
  { name: "Chickpeas 1kg", category: "Pulses", price: 340 },
];

// Black Tea's price went up on 1 July. Old orders keep the old price: the "copy on purpose".
const teaNewPrice = 1050;
const priceOn = (product, date) => (product.name === "Black Tea 450g" && date >= "2026-07-01" ? teaNewPrice : product.price);

const rows = [];
let orderNo = 1000;
for (let month = 1; month <= 12; month++) {
  const ordersThisMonth = 10 + Math.floor(rand() * 5);
  for (let i = 0; i < ordersThisMonth; i++) {
    orderNo++;
    const day = 1 + Math.floor(rand() * 28);
    const date = `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const customer = pick(customers);
    const lineCount = 1 + Math.floor(rand() * 3);
    const chosen = [...new Set(Array.from({ length: lineCount }, () => pick(products)))];
    const lines = chosen.map((p) => ({ product: p, quantity: 1 + Math.floor(rand() * 20), price: priceOn(p, date) }));
    rows.push({ order: `SO-${orderNo}`, date, customer, lines });
  }
}

// Planted problems, the kind every real spreadsheet has:
// 1. Update anomaly: someone typed Lahore Mart's city as Islamabad on one order only.
const lahoreOrders = rows.filter((r) => r.customer.name === "Lahore Mart");
lahoreOrders[Math.floor(lahoreOrders.length / 2)].cityOverride = "Islamabad";
// 2. The same product under a second spelling on two orders.
let renamed = 0;
for (const r of rows) {
  for (const l of r.lines) if (renamed < 2 && l.product.name === "Cooking Oil 5L" && r.date > "2026-05-01") { l.alias = "Cooking Oil 5 Litre"; renamed++; }
}
// 3. Repeating groups: on some orders all products were typed into one cell ("Sugar 1kg; Salt 800g").
const grouped = new Set(rows.filter((r) => r.lines.length > 1).filter((_, i) => i % 6 === 0).map((r) => r.order));
// 4. The one-time customer.
orderNo++;
rows.push({ order: `SO-${orderNo}`, date: "2026-03-14", customer: oneTimeCustomer, lines: [{ product: products[8], quantity: 6, price: products[8].price }] });
rows.sort((a, b) => a.date.localeCompare(b.date) || a.order.localeCompare(b.order));

const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
const values = [];
for (const r of rows) {
  const city = r.cityOverride ?? r.customer.city;
  const head = [q("demo"), q(r.order), q(r.date), q(r.customer.name), q(r.customer.email), q(city)];
  if (grouped.has(r.order)) {
    const names = r.lines.map((l) => l.alias ?? l.product.name).join("; ");
    values.push(`(${[...head, q(names), q(r.lines.map((l) => l.product.category).join("; ")), q(r.lines.map((l) => l.price).join("; ")), q(r.lines.map((l) => l.quantity).join("; "))].join(", ")})`);
  } else {
    for (const l of r.lines) {
      values.push(`(${[...head, q(l.alias ?? l.product.name), q(l.product.category), q(l.price), q(l.quantity)].join(", ")})`);
    }
  }
}

const sql = `-- 0001: the messy spreadsheet, loaded as it arrives (generated by scripts/generate-flat-sales.mjs).
-- One row per order line. Every row repeats the customer's name, email and city and the product's
-- name, category and price. All columns are text, like a spreadsheet export. Some product cells hold
-- several values separated by "; " (a repeating group), which breaks first normal form.
-- org_id says which company the spreadsheet belongs to: 'demo' is the demo company.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  row_id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         text NOT NULL,
  order_no       text NOT NULL,
  order_date     text NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL,
  product_names  text NOT NULL,
  categories     text NOT NULL,
  unit_prices    text NOT NULL,
  quantities     text NOT NULL
);

INSERT INTO staging.flat_sales
  (org_id, order_no, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities)
VALUES
${values.join(",\n")};
`;
writeFileSync(new URL("../db/migrations/0001_staging_flat_sales.sql", import.meta.url), sql);
console.log(`Wrote ${values.length} spreadsheet rows for ${rows.length} orders.`);
