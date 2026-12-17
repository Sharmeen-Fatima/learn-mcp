-- 0002: first normal form (1NF): one value per cell, no repeating groups.
-- staging.flat_sales breaks 1NF where product_names, categories, unit_prices and quantities hold
-- several values ("Sugar 1kg; Salt 800g"). Here each of those cells is split, so every row is one
-- order line with one product, and the text columns get real types (date, numeric, integer).
-- The key of this table is (org_id, order_no, line_no): one row per line of one order.

CREATE TABLE staging.sales_1nf (
  org_id         text    NOT NULL,
  order_no       text    NOT NULL,
  line_no        integer NOT NULL,
  order_date     date    NOT NULL,
  customer_name  text    NOT NULL,
  customer_email text    NOT NULL,
  customer_city  text    NOT NULL,
  product_name   text    NOT NULL,
  category       text    NOT NULL,
  unit_price     numeric(10, 2) NOT NULL,
  quantity       integer NOT NULL,
  PRIMARY KEY (org_id, order_no, line_no)
);

INSERT INTO staging.sales_1nf
SELECT
  f.org_id,
  f.order_no,
  -- Number the lines of each order in spreadsheet order (then by position inside a split cell).
  row_number() OVER (PARTITION BY f.org_id, f.order_no ORDER BY f.row_id, part.n)::integer AS line_no,
  f.order_date::date,
  f.customer_name,
  f.customer_email,
  f.customer_city,
  trim((string_to_array(f.product_names, ';'))[part.n]),
  trim((string_to_array(f.categories, ';'))[part.n]),
  trim((string_to_array(f.unit_prices, ';'))[part.n])::numeric(10, 2),
  trim((string_to_array(f.quantities, ';'))[part.n])::integer
FROM staging.flat_sales AS f
-- One output row per value in the product cell: n = 1, 2, 3 ...
CROSS JOIN LATERAL generate_series(1, cardinality(string_to_array(f.product_names, ';'))) AS part(n);
