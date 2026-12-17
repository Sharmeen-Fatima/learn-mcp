-- 0003: second and third normal form (2NF, 3NF), owned by a company.
--
-- 2NF: in staging.sales_1nf (key: org_id, order_no, line_no) the order date and the customer depend on
--      order_no alone, which is only PART of the key. They move to "orders", keyed by the order.
-- 3NF: the customer's name and city depend on the customer, and the product's name, category and
--      catalog price depend on the product, not on the order line's key. Each moves to its own table:
--      customers, products, and categories (a category name depends on the category, not the product).
--
-- Every table carries org_id (the company from step 4) and has it in every key, so a row can only
-- point at rows of the same company: FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id).

CREATE TABLE categories (
  org_id      text   NOT NULL CHECK (org_id <> ''),
  category_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (name <> ''),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE products (
  org_id      text   NOT NULL CHECK (org_id <> ''),
  product_id  bigint GENERATED ALWAYS AS IDENTITY,
  category_id bigint NOT NULL,
  name        text   NOT NULL CHECK (name <> ''),
  -- Today's catalog price. Past sales keep their own price in order_items.unit_price.
  list_price  numeric(10, 2) NOT NULL CHECK (list_price >= 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);

CREATE TABLE customers (
  org_id      text   NOT NULL CHECK (org_id <> ''),
  customer_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (name <> ''),
  email       text   NOT NULL CHECK (position('@' IN email) > 1),
  city        text   NOT NULL CHECK (city <> ''),
  PRIMARY KEY (org_id, customer_id),
  -- One customer per email within a company. The same email may exist in another company.
  UNIQUE (org_id, email)
);

CREATE TABLE orders (
  org_id      text   NOT NULL CHECK (org_id <> ''),
  order_id    bigint GENERATED ALWAYS AS IDENTITY,
  order_no    text   NOT NULL,
  customer_id bigint NOT NULL,
  order_date  date   NOT NULL,
  PRIMARY KEY (org_id, order_id),
  UNIQUE (org_id, order_no),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);

CREATE TABLE order_items (
  org_id     text    NOT NULL CHECK (org_id <> ''),
  order_id   bigint  NOT NULL,
  line_no    integer NOT NULL CHECK (line_no > 0),
  product_id bigint  NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  -- A copy on purpose: the price at the time of sale. It breaks 3NF deliberately, because a past
  -- sale must not change when the catalog price (products.list_price) changes.
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);

-- Indexes for the joins the tools run (the primary keys already index their own columns).
CREATE INDEX orders_by_customer ON orders (org_id, customer_id);
CREATE INDEX orders_by_date ON orders (org_id, order_date);
CREATE INDEX order_items_by_product ON order_items (org_id, product_id);
CREATE INDEX products_by_category ON products (org_id, category_id);

-- Cleaning decisions, made once, in one place:
-- * A product typed two ways is one product. staging.product_aliases maps each spelling to its real name.
-- * A customer is identified by email. Their city is the one on most of their rows (Lahore Mart was
--   typed as Islamabad on one order; most rows say Lahore).
-- * A product's list price is the price on its most recent sale.
CREATE TABLE staging.product_aliases (
  alias        text PRIMARY KEY,
  product_name text NOT NULL
);
INSERT INTO staging.product_aliases VALUES ('Cooking Oil 5 Litre', 'Cooking Oil 5L');

-- Moves one company's 1NF rows into the normalized tables. Migrations call it for the demo company,
-- and the seed script calls it to give a signed-in company its own copy of the sample data.
CREATE FUNCTION staging.load_company(source_org text, target_org text) RETURNS void
LANGUAGE sql AS $$
  WITH lines AS (
    SELECT s.*, coalesce(a.product_name, s.product_name) AS clean_product
    FROM staging.sales_1nf AS s
    LEFT JOIN staging.product_aliases AS a ON a.alias = s.product_name
    WHERE s.org_id = source_org
  )
  INSERT INTO categories (org_id, name)
  SELECT DISTINCT target_org, category FROM lines
  ON CONFLICT (org_id, name) DO NOTHING;

  WITH lines AS (
    SELECT s.*, coalesce(a.product_name, s.product_name) AS clean_product
    FROM staging.sales_1nf AS s
    LEFT JOIN staging.product_aliases AS a ON a.alias = s.product_name
    WHERE s.org_id = source_org
  ),
  latest AS (
    SELECT DISTINCT ON (clean_product) clean_product, category, unit_price
    FROM lines ORDER BY clean_product, order_date DESC, order_no DESC
  )
  INSERT INTO products (org_id, category_id, name, list_price)
  SELECT target_org, c.category_id, l.clean_product, l.unit_price
  FROM latest AS l JOIN categories AS c ON c.org_id = target_org AND c.name = l.category
  ON CONFLICT (org_id, name) DO NOTHING;

  WITH per_customer AS (
    SELECT customer_email, customer_name, customer_city, count(*) AS n
    FROM staging.sales_1nf WHERE org_id = source_org
    GROUP BY customer_email, customer_name, customer_city
  ),
  most_common AS (
    SELECT DISTINCT ON (customer_email) customer_email, customer_name, customer_city
    FROM per_customer ORDER BY customer_email, n DESC, customer_city
  )
  INSERT INTO customers (org_id, name, email, city)
  SELECT target_org, customer_name, customer_email, customer_city FROM most_common
  ON CONFLICT (org_id, email) DO NOTHING;

  INSERT INTO orders (org_id, order_no, customer_id, order_date)
  SELECT DISTINCT target_org, s.order_no, c.customer_id, s.order_date
  FROM staging.sales_1nf AS s
  JOIN customers AS c ON c.org_id = target_org AND c.email = s.customer_email
  WHERE s.org_id = source_org
  ON CONFLICT (org_id, order_no) DO NOTHING;

  INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
  SELECT target_org, o.order_id, s.line_no, p.product_id, s.quantity, s.unit_price
  FROM staging.sales_1nf AS s
  LEFT JOIN staging.product_aliases AS a ON a.alias = s.product_name
  JOIN orders AS o ON o.org_id = target_org AND o.order_no = s.order_no
  JOIN products AS p ON p.org_id = target_org AND p.name = coalesce(a.product_name, s.product_name)
  WHERE s.org_id = source_org
  ON CONFLICT (org_id, order_id, line_no) DO NOTHING;
$$;

SELECT staging.load_company('demo', 'demo');

-- Gives a signed-in company its own copy of the sample data: the spreadsheet, its 1NF form and the
-- normalized tables, all with that company's org_id. Used by scripts/seed.mjs. Safe to run twice.
CREATE FUNCTION staging.seed_company(target_org text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO staging.flat_sales
    (org_id, order_no, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities)
  SELECT target_org, order_no, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities
  FROM staging.flat_sales
  WHERE org_id = 'demo' AND NOT EXISTS (SELECT 1 FROM staging.flat_sales WHERE org_id = target_org)
  ORDER BY row_id;

  INSERT INTO staging.sales_1nf
  SELECT target_org, order_no, line_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity
  FROM staging.sales_1nf WHERE org_id = 'demo'
  ON CONFLICT (org_id, order_no, line_no) DO NOTHING;

  SELECT staging.load_company(target_org, target_org);
$$;
