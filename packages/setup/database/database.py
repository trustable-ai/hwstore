"""TrueERP — private setup action `setup/database`.

Responsibilities
----------------
1. Run the idempotent PostgreSQL migrations (the full TrueERP schema from
   docs/schema.sql). Every statement uses IF NOT EXISTS / CREATE OR REPLACE so
   the action can be re-run safely at any time.
2. Seed reference + catalog data behind a persistent marker table (`seed_log`),
   so demo seeds run exactly once and are never duplicated on re-deploy.

Security
--------
No database credentials, hosts, or connection details live in this module or
anywhere in the React frontend. The connection is provided by the platform as
`ctx.POSTGRESQL` (a live psycopg connection) via the generated wrapper, and is
never serialized to the browser.

Response format
---------------
Follows docs/backend-conventions.md §8: every return value is the envelope
`{"success": bool, "data": {...}, "error": str|None}`. The generated wrapper
nests it under "body" for the browser.

DDL ordering note
-----------------
The security tables (roles, permissions, users) are created BEFORE the
inventory domain because `inventory_movements.user_id` and
`stock_adjustments.user_id` carry foreign keys to `users(id)`. PostgreSQL
rejects a forward reference to a table that does not exist yet.
"""

import json
from datetime import date
from decimal import Decimal

# ---------------------------------------------------------------------------
# 1. MIGRATIONS — idempotent DDL, executed in dependency order.
# ---------------------------------------------------------------------------

DDL = [
    # -- helper trigger functions ------------------------------------------
    """
    CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      NEW.updated_at := now();
      RETURN NEW;
    END;
    $$
    """,
    """
    CREATE OR REPLACE FUNCTION block_mutation() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
    END;
    $$
    """,

    # -- catalog domain -----------------------------------------------------
    """
    CREATE TABLE IF NOT EXISTS units_of_measure (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      code        TEXT        NOT NULL,
      name        TEXT        NOT NULL,
      kind        TEXT        NOT NULL CHECK (kind IN ('count','weight','volume','length')),
      decimals    SMALLINT    NOT NULL DEFAULT 0 CHECK (decimals BETWEEN 0 AND 3),
      is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_uom_code ON units_of_measure(code)",
    # Step 8: extend the unit kind domain with 'area' (square meter) and add
    # packaging-oriented units (pack, roll). DROP+ADD keeps this idempotent on
    # both fresh and existing databases.
    "ALTER TABLE units_of_measure DROP CONSTRAINT IF EXISTS units_of_measure_kind_check",
    """
    ALTER TABLE units_of_measure
      ADD CONSTRAINT units_of_measure_kind_check
      CHECK (kind IN ('count','weight','volume','length','area'))
    """,

    """
    CREATE TABLE IF NOT EXISTS product_categories (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name        TEXT        NOT NULL,
      slug        TEXT        NOT NULL,
      description TEXT,
      sort_order  INT         NOT NULL DEFAULT 0,
      is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
      deleted_at  TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_name ON product_categories(name) WHERE deleted_at IS NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_slug ON product_categories(slug) WHERE deleted_at IS NULL",

    """
    CREATE TABLE IF NOT EXISTS brands (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name        TEXT        NOT NULL,
      country     TEXT,
      website     TEXT,
      is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
      deleted_at  TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_brands_name ON brands(name) WHERE deleted_at IS NULL",

    """
    CREATE TABLE IF NOT EXISTS products (
      id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      category_id     BIGINT       NOT NULL REFERENCES product_categories(id) ON DELETE RESTRICT,
      brand_id        BIGINT       REFERENCES brands(id)                 ON DELETE SET NULL,
      name            TEXT         NOT NULL,
      description     TEXT,
      tax_rate        NUMERIC(5,2) NOT NULL DEFAULT 22.00 CHECK (tax_rate >= 0 AND tax_rate <= 100),
      is_sample_data  BOOLEAN      NOT NULL DEFAULT FALSE,
      is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
      deleted_at      TIMESTAMPTZ,
      created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
    )
    """,
    # schema-drift repair: an earlier deploy may have created this table before
    # the column existed; CREATE TABLE IF NOT EXISTS never adds columns.
    "ALTER TABLE IF EXISTS products ADD COLUMN IF NOT EXISTS is_sample_data BOOLEAN NOT NULL DEFAULT FALSE",
    "CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id)",
    "CREATE INDEX IF NOT EXISTS idx_products_brand    ON products(brand_id)",
    "CREATE INDEX IF NOT EXISTS idx_products_name     ON products(lower(name))",

    """
    CREATE TABLE IF NOT EXISTS product_variants (
      id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      product_id     BIGINT        NOT NULL REFERENCES products(id)          ON DELETE CASCADE,
      sku            TEXT          NOT NULL,
      uom_id         BIGINT        NOT NULL REFERENCES units_of_measure(id)  ON DELETE RESTRICT,
      attributes     JSONB         NOT NULL DEFAULT '{}',
      cost_price     NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
      retail_price   NUMERIC(12,4) NOT NULL CHECK (retail_price >= 0),
      min_price      NUMERIC(12,4) CHECK (min_price IS NULL OR min_price >= 0),
      is_package     BOOLEAN       NOT NULL DEFAULT FALSE,
      pack_qty       INT           NOT NULL DEFAULT 1 CHECK (pack_qty >= 1),
      reorder_point  NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
      shelf_location TEXT,
      is_active      BOOLEAN       NOT NULL DEFAULT TRUE,
      deleted_at     TIMESTAMPTZ,
      created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    # schema-drift repair: see products.is_sample_data note above.
    "ALTER TABLE IF EXISTS product_variants ADD COLUMN IF NOT EXISTS shelf_location TEXT",
    # Step 8 pricing/packaging columns (idempotent drift repair).
    "ALTER TABLE IF EXISTS product_variants ADD COLUMN IF NOT EXISTS min_price NUMERIC(12,4) CHECK (min_price IS NULL OR min_price >= 0)",
    "ALTER TABLE IF EXISTS product_variants ADD COLUMN IF NOT EXISTS is_package BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE IF EXISTS product_variants ADD COLUMN IF NOT EXISTS pack_qty INT NOT NULL DEFAULT 1 CHECK (pack_qty >= 1)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_variants_sku ON product_variants(sku) WHERE deleted_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_variants_product   ON product_variants(product_id)",

    """
    CREATE TABLE IF NOT EXISTS product_images (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      product_id  BIGINT       NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      url         TEXT         NOT NULL,
      alt_text    TEXT,
      sort_order  INT          NOT NULL DEFAULT 0,
      is_primary  BOOLEAN      NOT NULL DEFAULT FALSE,
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id)",

    """
    CREATE TABLE IF NOT EXISTS barcodes (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      variant_id  BIGINT      NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
      code        TEXT        NOT NULL,
      symbology   TEXT        NOT NULL CHECK (symbology IN ('EAN13','EAN8','CODE128','QR','INTERNAL')),
      is_primary  BOOLEAN     NOT NULL DEFAULT FALSE,
      label       TEXT,
      status      TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active','printed','disabled')),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_barcodes_code ON barcodes(code)",
    "CREATE INDEX IF NOT EXISTS idx_barcodes_variant    ON barcodes(variant_id)",

    """
    CREATE TABLE IF NOT EXISTS product_alt_codes (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      variant_id  BIGINT      NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
      code        TEXT        NOT NULL,
      kind        TEXT        NOT NULL DEFAULT 'internal'
                  CHECK (kind IN ('manufacturer','supplier','internal')),
      label       TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_alt_codes_code ON product_alt_codes(code)",
    "CREATE INDEX IF NOT EXISTS idx_alt_codes_variant ON product_alt_codes(variant_id)",

    """
    CREATE TABLE IF NOT EXISTS discount_rules (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name        TEXT         NOT NULL,
      description TEXT,
      kind        TEXT         NOT NULL CHECK (kind IN ('percent','fixed')),
      amount      NUMERIC(12,4) NOT NULL CHECK (amount >= 0),
      min_qty     NUMERIC(12,3) NOT NULL DEFAULT 1 CHECK (min_qty >= 0),
      category_id BIGINT       REFERENCES product_categories(id) ON DELETE CASCADE,
      brand_id    BIGINT       REFERENCES brands(id) ON DELETE SET NULL,
      is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_discount_rules_name ON discount_rules(name)",
    "CREATE INDEX IF NOT EXISTS idx_discount_rules_category ON discount_rules(category_id)",

    # -- warehouses (needed before inventory) -------------------------------
    """
    CREATE TABLE IF NOT EXISTS warehouses (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      code        TEXT        NOT NULL,
      name        TEXT        NOT NULL,
      is_default  BOOLEAN     NOT NULL DEFAULT FALSE,
      address     TEXT,
      is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_warehouses_code ON warehouses(code)",

    # -- security domain (created BEFORE inventory: users FK target) --------
    """
    CREATE TABLE IF NOT EXISTS roles (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      key         TEXT NOT NULL,
      name        TEXT NOT NULL,
      description TEXT,
      is_system   BOOLEAN NOT NULL DEFAULT FALSE
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_key ON roles(key)",

    """
    CREATE TABLE IF NOT EXISTS permissions (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      key         TEXT NOT NULL,
      description TEXT
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_permissions_key ON permissions(key)",

    """
    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id       BIGINT NOT NULL REFERENCES roles(id)       ON DELETE CASCADE,
      permission_id BIGINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      PRIMARY KEY (role_id, permission_id)
    )
    """,

    """
    CREATE TABLE IF NOT EXISTS users (
      id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      role_id       BIGINT      NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
      email         TEXT        NOT NULL,
      full_name     TEXT        NOT NULL,
      password_hash TEXT,
      is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
      last_login_at TIMESTAMPTZ,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON users(lower(email))",

    """
    CREATE TABLE IF NOT EXISTS audit_logs (
      id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id         BIGINT REFERENCES users(id) ON DELETE SET NULL,
      action          TEXT NOT NULL,
      entity_type     TEXT NOT NULL,
      entity_id       BIGINT,
      document_number TEXT,
      old_values      JSONB,
      new_values      JSONB,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id)",
    "CREATE INDEX IF NOT EXISTS idx_audit_time   ON audit_logs(created_at)",

    # -- inventory domain ---------------------------------------------------
    """
    CREATE TABLE IF NOT EXISTS inventory (
      warehouse_id  BIGINT        NOT NULL REFERENCES warehouses(id)        ON DELETE RESTRICT,
      variant_id    BIGINT        NOT NULL REFERENCES product_variants(id)  ON DELETE CASCADE,
      qty_on_hand   NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
      qty_reserved  NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty_reserved >= 0),
      updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
      PRIMARY KEY (warehouse_id, variant_id)
    )
    """,

    """
    CREATE TABLE IF NOT EXISTS inventory_movements (
      id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      warehouse_id    BIGINT        NOT NULL REFERENCES warehouses(id)       ON DELETE RESTRICT,
      variant_id      BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
      movement_type   TEXT          NOT NULL CHECK (movement_type IN
                      ('purchase','sale','sale_return','adjustment','transfer','damage','count')),
      qty             NUMERIC(12,3) NOT NULL CHECK (qty <> 0),
      doc_type        TEXT          CHECK (doc_type IN ('sale','return','quote','po','receipt','adjustment','transfer')),
      doc_id          BIGINT,
      document_number TEXT,
      unit_cost       NUMERIC(12,4),
      user_id         BIGINT        REFERENCES users(id)         ON DELETE SET NULL,
      note            TEXT,
      created_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_movements_variant_time ON inventory_movements(variant_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_movements_warehouse    ON inventory_movements(warehouse_id)",
    "CREATE INDEX IF NOT EXISTS idx_movements_doc          ON inventory_movements(doc_type, doc_id)",
    "DROP TRIGGER IF EXISTS trg_movements_immutable ON inventory_movements",
    """
    CREATE TRIGGER trg_movements_immutable
      BEFORE UPDATE OR DELETE ON inventory_movements
      FOR EACH ROW EXECUTE FUNCTION block_mutation()
    """,

    """
    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      number        TEXT          NOT NULL,
      warehouse_id  BIGINT        NOT NULL REFERENCES warehouses(id)       ON DELETE RESTRICT,
      variant_id    BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
      qty_change    NUMERIC(12,3) NOT NULL CHECK (qty_change <> 0),
      reason        TEXT          NOT NULL CHECK (reason IN ('damage','theft','count_correction','sample','other')),
      status        TEXT          NOT NULL DEFAULT 'posted' CHECK (status IN ('draft','posted','cancelled')),
      user_id       BIGINT        REFERENCES users(id)      ON DELETE SET NULL,
      note          TEXT,
      created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
      posted_at     TIMESTAMPTZ
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_adjustments_number ON stock_adjustments(number)",
    "CREATE INDEX IF NOT EXISTS idx_adjustments_variant      ON stock_adjustments(variant_id)",

    # -- partner domain -----------------------------------------------------
    """
    CREATE TABLE IF NOT EXISTS customers (
      id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      code              TEXT          NOT NULL,
      customer_type     TEXT          NOT NULL DEFAULT 'retail'
                        CHECK (customer_type IN ('retail','trade','contractor')),
      name              TEXT          NOT NULL,
      vat_number        TEXT,
      email             TEXT,
      phone             TEXT,
      credit_limit      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
      balance           NUMERIC(12,2) NOT NULL DEFAULT 0,
      tax_rate_default  NUMERIC(5,2)  NOT NULL DEFAULT 22.00,
      notes             TEXT,
      is_active         BOOLEAN       NOT NULL DEFAULT TRUE,
      deleted_at        TIMESTAMPTZ,
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    # schema-drift repair: the first deploy created customers WITHOUT deleted_at
    # (bug), so the partial unique index below failed. ALTER adds the column to
    # the already-existing table; it is a no-op on a fresh or correct table.
    "ALTER TABLE IF EXISTS customers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
    "ALTER TABLE IF EXISTS customers ADD COLUMN IF NOT EXISTS notes TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_code ON customers(code) WHERE deleted_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_customers_name       ON customers(lower(name))",

    """
    CREATE TABLE IF NOT EXISTS suppliers (
      id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      code            TEXT          NOT NULL,
      name            TEXT          NOT NULL,
      vat_number      TEXT,
      email           TEXT,
      phone           TEXT,
      payment_terms   TEXT,
      lead_time_days  INT           CHECK (lead_time_days IS NULL OR lead_time_days >= 0),
      notes           TEXT,
      is_active       BOOLEAN       NOT NULL DEFAULT TRUE,
      deleted_at      TIMESTAMPTZ,
      created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    # schema-drift repair: see customers.deleted_at note above.
    "ALTER TABLE IF EXISTS suppliers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
    "ALTER TABLE IF EXISTS suppliers ADD COLUMN IF NOT EXISTS notes TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_code ON suppliers(code) WHERE deleted_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_suppliers_name       ON suppliers(lower(name))",

    """
    CREATE TABLE IF NOT EXISTS contacts (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      customer_id BIGINT REFERENCES customers(id) ON DELETE CASCADE,
      supplier_id BIGINT REFERENCES suppliers(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      role        TEXT,
      email       TEXT,
      phone       TEXT,
      is_primary  BOOLEAN NOT NULL DEFAULT FALSE,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((customer_id IS NULL) <> (supplier_id IS NULL))
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_contacts_customer ON contacts(customer_id)",
    "CREATE INDEX IF NOT EXISTS idx_contacts_supplier ON contacts(supplier_id)",

    """
    CREATE TABLE IF NOT EXISTS addresses (
      id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      customer_id  BIGINT REFERENCES customers(id) ON DELETE CASCADE,
      supplier_id  BIGINT REFERENCES suppliers(id) ON DELETE CASCADE,
      address_type TEXT NOT NULL CHECK (address_type IN ('billing','shipping','physical','legal')),
      line1        TEXT NOT NULL,
      line2        TEXT,
      city         TEXT NOT NULL,
      postal_code  TEXT NOT NULL,
      country      TEXT NOT NULL DEFAULT 'IT',
      is_primary   BOOLEAN NOT NULL DEFAULT FALSE,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((customer_id IS NULL) <> (supplier_id IS NULL))
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_addresses_customer ON addresses(customer_id)",
    "CREATE INDEX IF NOT EXISTS idx_addresses_supplier ON addresses(supplier_id)",

    # -- support: document numbering + seed markers -------------------------
    """
    CREATE TABLE IF NOT EXISTS document_sequences (
      doc_type    TEXT NOT NULL CHECK (doc_type IN
                  ('sale','return','quote','po','receipt','adjustment','expense')),
      seq_year    INT  NOT NULL,
      last_number BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY (doc_type, seq_year)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS seed_log (
      marker      TEXT PRIMARY KEY,
      seeded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      details     JSONB
    )
    """,

    # -- sales domain -------------------------------------------------------
    """
    CREATE TABLE IF NOT EXISTS quotes (
      id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      number        TEXT          NOT NULL,
      customer_id   BIGINT        REFERENCES customers(id) ON DELETE SET NULL,
      warehouse_id  BIGINT        NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
      status        TEXT          NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','sent','accepted','rejected','expired')),
      valid_until   DATE,
      subtotal      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
      tax_total     NUMERIC(12,2) NOT NULL DEFAULT 0,
      total         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
      created_by    BIGINT        REFERENCES users(id) ON DELETE SET NULL,
      note          TEXT,
      created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_quotes_number ON quotes(number)",
    "CREATE INDEX IF NOT EXISTS idx_quotes_customer     ON quotes(customer_id)",
    "CREATE INDEX IF NOT EXISTS idx_quotes_status       ON quotes(status)",

    """
    CREATE TABLE IF NOT EXISTS quote_items (
      id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      quote_id      BIGINT        NOT NULL REFERENCES quotes(id)            ON DELETE CASCADE,
      variant_id    BIGINT        NOT NULL REFERENCES product_variants(id)  ON DELETE RESTRICT,
      product_name  TEXT          NOT NULL,
      sku           TEXT          NOT NULL,
      qty           NUMERIC(12,3) NOT NULL CHECK (qty > 0),
      unit_price    NUMERIC(12,4) NOT NULL CHECK (unit_price >= 0),
      discount_pct  NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
      tax_rate      NUMERIC(5,2)  NOT NULL DEFAULT 22.00,
      line_subtotal NUMERIC(12,2) NOT NULL,
      line_tax      NUMERIC(12,2) NOT NULL,
      line_total    NUMERIC(12,2) NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_quote_items_quote   ON quote_items(quote_id)",
    "CREATE INDEX IF NOT EXISTS idx_quote_items_variant ON quote_items(variant_id)",

    """
    CREATE TABLE IF NOT EXISTS sales (
      id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      number         TEXT          NOT NULL,
      sold_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
      customer_id    BIGINT        REFERENCES customers(id) ON DELETE SET NULL,
      warehouse_id   BIGINT        NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
      cashier_id     BIGINT        REFERENCES users(id) ON DELETE SET NULL,
      quote_id       BIGINT        REFERENCES quotes(id) ON DELETE SET NULL,
      status         TEXT          NOT NULL DEFAULT 'held'
                     CHECK (status IN ('held','completed','refunded','cancelled')),
      subtotal       NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
      discount_total NUMERIC(12,2) NOT NULL DEFAULT 0,
      tax_total      NUMERIC(12,2) NOT NULL DEFAULT 0,
      total          NUMERIC(12,2) NOT NULL CHECK (total >= 0),
      note           TEXT,
      created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_number ON sales(number)",
    "CREATE INDEX IF NOT EXISTS idx_sales_sold_at      ON sales(sold_at)",
    "CREATE INDEX IF NOT EXISTS idx_sales_customer     ON sales(customer_id)",
    "CREATE INDEX IF NOT EXISTS idx_sales_status       ON sales(status)",
    # Step 12: idempotency key prevents duplicate sale submissions (double
    # clicks / retried checkouts). Partial unique index ignores NULL keys.
    "ALTER TABLE IF EXISTS sales ADD COLUMN IF NOT EXISTS idempotency_key TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_idempotency_key ON sales(idempotency_key) WHERE idempotency_key IS NOT NULL",

    """
    CREATE TABLE IF NOT EXISTS sale_items (
      id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      sale_id       BIGINT        NOT NULL REFERENCES sales(id)            ON DELETE CASCADE,
      variant_id    BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
      product_name  TEXT          NOT NULL,
      sku           TEXT          NOT NULL,
      qty           NUMERIC(12,3) NOT NULL CHECK (qty > 0),
      unit_price    NUMERIC(12,4) NOT NULL CHECK (unit_price >= 0),
      discount_pct  NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
      tax_rate      NUMERIC(5,2)  NOT NULL DEFAULT 22.00,
      line_subtotal NUMERIC(12,2) NOT NULL,
      line_tax      NUMERIC(12,2) NOT NULL,
      line_total    NUMERIC(12,2) NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_sale_items_sale    ON sale_items(sale_id)",
    "CREATE INDEX IF NOT EXISTS idx_sale_items_variant ON sale_items(variant_id)",

    """
    CREATE TABLE IF NOT EXISTS sale_payments (
      id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      sale_id   BIGINT        NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      method    TEXT          NOT NULL CHECK (method IN ('cash','card','transfer','account','gift_card')),
      amount    NUMERIC(12,2) NOT NULL CHECK (amount > 0),
      tendered  NUMERIC(12,2),
      reference TEXT,
      paid_at   TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments(sale_id)",

    # Step 12: configurable payment methods for the point of sale. The
    # sale_payments.method CHECK constraint stays as a DB-level backstop;
    # this table drives which methods the POS offers and their labels.
    """
    CREATE TABLE IF NOT EXISTS payment_methods (
      code               TEXT        PRIMARY KEY,
      label              TEXT        NOT NULL,
      description        TEXT,
      is_active          BOOLEAN     NOT NULL DEFAULT TRUE,
      sort_order         INT         NOT NULL DEFAULT 0,
      requires_reference BOOLEAN     NOT NULL DEFAULT FALSE,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,

    """
    CREATE TABLE IF NOT EXISTS sale_returns (
      id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      number        TEXT          NOT NULL,
      sale_id       BIGINT        NOT NULL REFERENCES sales(id)       ON DELETE RESTRICT,
      customer_id   BIGINT        REFERENCES customers(id) ON DELETE SET NULL,
      status        TEXT          NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','approved','completed','rejected')),
      refund_method TEXT          CHECK (refund_method IN ('cash','card','transfer','account','credit_note')),
      total         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
      reason        TEXT,
      requested_by  BIGINT        REFERENCES users(id) ON DELETE SET NULL,
      approved_by   BIGINT        REFERENCES users(id) ON DELETE SET NULL,
      requested_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
      processed_at  TIMESTAMPTZ,
      note          TEXT
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_returns_number ON sale_returns(number)",
    "CREATE INDEX IF NOT EXISTS idx_returns_sale         ON sale_returns(sale_id)",
    "CREATE INDEX IF NOT EXISTS idx_returns_status       ON sale_returns(status)",

    """
    CREATE TABLE IF NOT EXISTS return_items (
      id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      return_id    BIGINT        NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
      sale_item_id BIGINT        NOT NULL REFERENCES sale_items(id)   ON DELETE RESTRICT,
      variant_id   BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
      qty          NUMERIC(12,3) NOT NULL CHECK (qty > 0),
      unit_price   NUMERIC(12,4) NOT NULL,
      restock      BOOLEAN       NOT NULL DEFAULT TRUE,
      line_total   NUMERIC(12,2) NOT NULL,
      note         TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_return_items_return ON return_items(return_id)",

    # -- purchasing domain ----------------------------------------------------
    # Step 16 extensions: purchase_orders.discount_total / purchase_orders.tax_rate,
    # purchase_order_items.discount_pct and goods_receipts.idempotency_key are
    # added both here (fresh installs) and via idempotent ALTERs below (existing
    # databases). The seed math (line_total = qty * unit_cost, tax = 22% of
    # subtotal) matches the new column defaults exactly.
    """
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      number        TEXT          NOT NULL,
      supplier_id   BIGINT        NOT NULL REFERENCES suppliers(id)   ON DELETE RESTRICT,
      warehouse_id  BIGINT        NOT NULL REFERENCES warehouses(id)  ON DELETE RESTRICT,
      status        TEXT          NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','ordered','partial','received','cancelled')),
      ordered_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
      expected_date DATE,
      subtotal      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
      discount_total NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
      tax_rate      NUMERIC(5,2)  NOT NULL DEFAULT 22.00 CHECK (tax_rate >= 0),
      tax_total     NUMERIC(12,2) NOT NULL DEFAULT 0,
      total         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
      created_by    BIGINT        REFERENCES users(id) ON DELETE SET NULL,
      note          TEXT,
      created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_number  ON purchase_orders(number)",
    "CREATE INDEX IF NOT EXISTS idx_pos_supplier      ON purchase_orders(supplier_id)",
    "CREATE INDEX IF NOT EXISTS idx_pos_status        ON purchase_orders(status)",
    "ALTER TABLE IF EXISTS purchase_orders ADD COLUMN IF NOT EXISTS discount_total NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0)",
    "ALTER TABLE IF EXISTS purchase_orders ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2) NOT NULL DEFAULT 22.00 CHECK (tax_rate >= 0)",

    """
    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      po_id        BIGINT        NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      variant_id   BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
      product_name TEXT          NOT NULL,
      sku          TEXT          NOT NULL,
      qty_ordered  NUMERIC(12,3) NOT NULL CHECK (qty_ordered > 0),
      qty_received NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
      unit_cost    NUMERIC(12,4) NOT NULL CHECK (unit_cost >= 0),
      discount_pct NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
      line_total   NUMERIC(12,2) NOT NULL,
      CHECK (qty_received <= qty_ordered)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_po_items_po      ON purchase_order_items(po_id)",
    "CREATE INDEX IF NOT EXISTS idx_po_items_variant ON purchase_order_items(variant_id)",
    "ALTER TABLE IF EXISTS purchase_order_items ADD COLUMN IF NOT EXISTS discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100)",

    """
    CREATE TABLE IF NOT EXISTS goods_receipts (
      id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      number             TEXT        NOT NULL,
      purchase_order_id  BIGINT      REFERENCES purchase_orders(id) ON DELETE SET NULL,
      supplier_id        BIGINT      REFERENCES suppliers(id) ON DELETE SET NULL,
      warehouse_id       BIGINT      NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
      status             TEXT        NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','completed','cancelled')),
      received_at        TIMESTAMPTZ,
      received_by        BIGINT      REFERENCES users(id) ON DELETE SET NULL,
      note               TEXT,
      idempotency_key    TEXT,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_number ON goods_receipts(number)",
    "CREATE INDEX IF NOT EXISTS idx_receipts_po           ON goods_receipts(purchase_order_id)",
    "ALTER TABLE IF EXISTS goods_receipts ADD COLUMN IF NOT EXISTS idempotency_key TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_idempotency_key ON goods_receipts(idempotency_key) WHERE idempotency_key IS NOT NULL",

    """
    CREATE TABLE IF NOT EXISTS goods_receipt_items (
      id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      receipt_id  BIGINT        NOT NULL REFERENCES goods_receipts(id)    ON DELETE CASCADE,
      po_item_id  BIGINT        REFERENCES purchase_order_items(id)       ON DELETE SET NULL,
      variant_id  BIGINT        NOT NULL REFERENCES product_variants(id)  ON DELETE RESTRICT,
      product_name TEXT         NOT NULL,
      qty         NUMERIC(12,3) NOT NULL CHECK (qty > 0),
      unit_cost   NUMERIC(12,4) NOT NULL CHECK (unit_cost >= 0),
      line_total  NUMERIC(12,2) NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt ON goods_receipt_items(receipt_id)",
    "CREATE INDEX IF NOT EXISTS idx_receipt_items_po_item ON goods_receipt_items(po_item_id)",

    # -- finance domain -----------------------------------------------------
    """
    CREATE TABLE IF NOT EXISTS expenses (
      id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      number         TEXT        NOT NULL,
      category       TEXT        NOT NULL CHECK (category IN
                       ('rent','utilities','salaries','transport','marketing','maintenance','supplies','insurance','other')),
      amount         NUMERIC(12,2) NOT NULL CHECK (amount > 0),
      expense_date   DATE        NOT NULL DEFAULT CURRENT_DATE,
      vendor         TEXT,
      payment_method TEXT        CHECK (payment_method IN ('cash','card','transfer','account')),
      receipt_url    TEXT,
      user_id        BIGINT      REFERENCES users(id) ON DELETE SET NULL,
      note           TEXT,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_expenses_number ON expenses(number)",
    "CREATE INDEX IF NOT EXISTS idx_expenses_date         ON expenses(expense_date)",
    "CREATE INDEX IF NOT EXISTS idx_expenses_category     ON expenses(category)",

    # -- updated_at triggers ------------------------------------------------
    """
    DO $$
    DECLARE t TEXT;
    BEGIN
      FOREACH t IN ARRAY ARRAY[
        'product_categories','brands','products','product_variants',
        'customers','suppliers','users','quotes','sales','payment_methods',
        'purchase_orders'
      ] LOOP
        EXECUTE format(
          'DROP TRIGGER IF EXISTS trg_%1$s_updated ON %1$s;
           CREATE TRIGGER trg_%1$s_updated BEFORE UPDATE ON %1$s
           FOR EACH ROW EXECUTE FUNCTION set_updated_at();', t);
      END LOOP;
    END;
    $$
    """,
]

# ---------------------------------------------------------------------------
# 1b. STALE-SCHEMA REPAIR
# ---------------------------------------------------------------------------
# A previous or incompatible schema may have left tables behind that are
# missing TrueERP columns (for example an early `customers` table created
# without the `code` column). `CREATE TABLE IF NOT EXISTS` cannot repair an
# existing table, so before migrating we detect the drift — a managed table
# that is present but missing a column the healthy schema always has — and
# drop it so the migration recreates it cleanly.
#
# Each entry maps a managed table to one column guaranteed to exist in the
# healthy schema; absence of that column proves the table is stale. The check
# is a no-op on a healthy or fresh database, so this stays idempotent and
# never touches real data on a correct schema.
TABLE_SIGNATURES = {
    "units_of_measure": "code",
    "product_categories": "slug",
    "brands": "name",
    "products": "category_id",
    "product_variants": "sku",
    "product_images": "url",
    "barcodes": "code",
    "product_alt_codes": "code",
    "discount_rules": "name",
    "warehouses": "code",
    "roles": "key",
    "permissions": "key",
    "role_permissions": "role_id",
    "users": "email",
    "audit_logs": "action",
    "inventory": "qty_on_hand",
    "inventory_movements": "movement_type",
    "stock_adjustments": "number",
    "customers": "code",
    "suppliers": "code",
    "contacts": "name",
    "addresses": "line1",
    "document_sequences": "doc_type",
    "seed_log": "marker",
    "quotes": "number",
    "quote_items": "product_name",
    "sales": "number",
    "sale_items": "product_name",
    "sale_payments": "method",
    "sale_returns": "number",
    "return_items": "return_id",
    "purchase_orders": "number",
    "purchase_order_items": "product_name",
    "goods_receipts": "number",
    "goods_receipt_items": "product_name",
    "expenses": "number",
}


def _repair_stale_tables(conn):
    """Drop managed tables that exist but do not match the target schema.

    Returns the list of dropped table names. Idempotent: on a healthy or fresh
    database every signature column is present (or the table is absent), so
    nothing is dropped.
    """
    dropped = []
    with conn.cursor() as cur:
        for table, signature in TABLE_SIGNATURES.items():
            cur.execute(
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_schema = current_schema() "
                "AND table_name = %s AND column_name = %s",
                (table, signature),
            )
            if cur.fetchone() is not None:
                continue  # healthy: the signature column is present
            cur.execute(
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_schema = current_schema() AND table_name = %s",
                (table,),
            )
            if cur.fetchone() is None:
                continue  # absent: CREATE TABLE will create it
            # Present but stale -> drop so the migration recreates it. The
            # table name comes from the hardcoded TABLE_SIGNATURES whitelist.
            cur.execute("DROP TABLE IF EXISTS {} CASCADE".format(table))
            dropped.append(table)
    conn.commit()
    return dropped


# ---------------------------------------------------------------------------
# 2. SEED DATA
# ---------------------------------------------------------------------------

UNITS = [
    ("pc", "Piece", "count", 0),
    ("box", "Box", "count", 0),
    ("pair", "Pair", "count", 0),
    ("set", "Set", "count", 0),
    ("m", "Meter", "length", 2),
    ("kg", "Kilogram", "weight", 3),
    ("L", "Liter", "volume", 2),
]

ROLES = [
    ("admin", "Administrator", "Full access to every module and setting", True),
    ("manager", "Store manager", "All operations except user management", True),
    ("cashier", "Cashier", "Point-of-sale sales and quotes", True),
    ("stock-keeper", "Stock keeper", "Inventory, counts and purchasing", True),
]

PERMISSIONS = [
    ("catalog.view", "View products, categories and brands"),
    ("catalog.edit", "Create and edit catalog records"),
    ("sales.create", "Create and complete sales"),
    ("sales.view", "View sales and sale details"),
    ("sales.refund", "Process sales returns and refunds"),
    ("quotes.manage", "Create and manage quotes"),
    ("purchasing.manage", "Create and manage purchase orders"),
    ("purchasing.receive", "Receive goods against purchase orders"),
    ("inventory.view", "View stock levels and movements"),
    ("inventory.adjust", "Post stock adjustments and counts"),
    ("partners.manage", "Manage customers and suppliers"),
    ("finance.view", "View expenses and financial reports"),
    ("finance.manage", "Create and edit expenses"),
    ("reports.view", "View reports and dashboards"),
    ("users.manage", "Manage users and roles"),
    ("settings.manage", "Change store settings"),
    ("audit.view", "View the audit log"),
]

ALL_PERM_KEYS = [p[0] for p in PERMISSIONS]
ROLE_GRANTS = {
    "admin": list(ALL_PERM_KEYS),
    "manager": [k for k in ALL_PERM_KEYS if k != "users.manage"],
    "cashier": ["catalog.view", "sales.create", "sales.view", "quotes.manage", "inventory.view"],
    "stock-keeper": ["catalog.view", "purchasing.manage", "purchasing.receive",
                     "inventory.view", "inventory.adjust"],
}

WAREHOUSES = [
    ("STORE", "Main store", True, "Viale dell'Artigianato 12, Brescia"),
    ("YARD", "Yard — external storage", False, "Viale dell'Artigianato 12, Brescia"),
]

# Step 8: additional configurable units (Piece, Box, Pack, Meter, Square meter,
# Kilogram, Liter, Roll). Seeded through a separate marker so databases that
# already ran the `reference` batch still receive them.
EXTRA_UNITS = [
    ("pack", "Pack", "count", 0),
    ("m2", "Square meter", "area", 2),
    ("roll", "Roll", "count", 0),
]

# Sample discount rules (name, description, kind, amount, min_qty,
# category slug or None, brand name or None).
DISCOUNT_RULES = [
    ("Trade discount — power tools",
     "10% off for trade customers on the power tools category.",
     "percent", 10.0, 1, "power-tools", None),
    ("Bulk fasteners",
     "5% off when buying 10 or more boxes of fasteners.",
     "percent", 5.0, 10, "fasteners", None),
    ("Bosch loyalty",
     "Fixed €5 off every Bosch item.",
     "fixed", 5.0, 1, None, "Bosch"),
]

# Alternative product codes seeded for demonstration (variant SKU, code, kind,
# label). Idempotent via the unique code index.
ALT_CODES = [
    ("PT-BOS-DR18", "BOS-GSB18V55", "manufacturer", "Bosch manufacturer code"),
    ("PT-MAK-GR18", "MAK-GR180L", "manufacturer", "Makita manufacturer code"),
    ("HT-STN-HAM", "STN-20-001", "supplier", "Stanley supplier code"),
    ("IMG-001", "TOOL-HAMMER-01", "internal", "Internal shelf code"),
]

CATEGORIES = [
    ("Power Tools", "power-tools", "Drills, grinders, saws and cordless systems", 1),
    ("Hand Tools", "hand-tools", "Hammers, wrenches, screwdrivers, pliers", 2),
    ("Construction Materials", "construction-materials", "Cement, mortar, bricks, drywall", 3),
    ("Electrical Supplies", "electrical-supplies", "Cables, sockets, breakers, lighting", 4),
    ("Plumbing", "plumbing", "Pipes, fittings, valves, taps", 5),
    ("Paint & Coatings", "paint-coatings", "Wall paint, primers, brushes, rollers", 6),
    ("Fasteners", "fasteners", "Screws, nails, anchors, bolts", 7),
    ("Gardening", "gardening", "Hand tools, irrigation, planters, soil", 8),
    ("Adhesives & Sealants", "adhesives-sealants", "Glues, silicone, epoxies, tapes", 9),
    ("Safety & Workwear", "safety-workwear", "Gloves, goggles, masks, helmets", 10),
    ("Locks & Hardware", "locks-hardware", "Padlocks, hinges, hasps and door furniture", 11),
]

BRANDS = [
    ("Bosch", "Germany", "bosch-home.com"),
    ("Makita", "Japan", None),
    ("Stanley", "USA", None),
    ("DeWalt", "USA", None),
    ("Einhell", "Germany", None),
    ("Philips", "Netherlands", None),
    ("Legrand", "France", None),
    ("Grohe", "Germany", None),
    ("Sikkens", "Netherlands", None),
    ("Wagner", "USA", None),
    ("Palmer", "Italy", None),
    ("Gardena", "Germany", None),
]

# The 16 tools identified from the supplied products.png image (Step 2).
# Prices are the supplied example prices; cost/stock/shelf are sample data.
# Brand and barcode are unknown from the image and intentionally omitted.
IMAGE_TOOLS = [
    {"sku": "IMG-001", "name": "Claw hammer", "cat": "hand-tools", "unit": "pc", "cost": 8.9, "retail": 14.9, "stock": 24, "reorder": 8, "shelf": "IMG-01", "desc": "Steel claw hammer with a non-slip grip for driving and removing nails.", "img": "/products/0101-claw-hammer.png", "created": "2025-06-15"},
    {"sku": "IMG-002", "name": "Cordless drill", "cat": "power-tools", "unit": "pc", "cost": 41.9, "retail": 69.9, "stock": 12, "reorder": 4, "shelf": "IMG-02", "desc": "Compact cordless drill for everyday drilling and screwdriving jobs.", "img": "/products/0102-cordless-drill.png", "created": "2025-06-15"},
    {"sku": "IMG-003", "name": "Adjustable wrench", "cat": "hand-tools", "unit": "pc", "cost": 7.7, "retail": 12.9, "stock": 18, "reorder": 6, "shelf": "IMG-03", "desc": "Steel wrench with an adjustable jaw for gripping nuts and bolts of different sizes.", "img": "/products/0103-adjustable-wrench.png", "created": "2025-06-15"},
    {"sku": "IMG-004", "name": "Screwdriver", "cat": "hand-tools", "unit": "pc", "cost": 3.5, "retail": 5.9, "stock": 40, "reorder": 12, "shelf": "IMG-04", "desc": "Hand screwdriver with a comfortable red handle for household repairs.", "img": "/products/0104-screwdriver.png", "created": "2025-06-15"},
    {"sku": "IMG-005", "name": "Tape measure", "cat": "hand-tools", "unit": "pc", "cost": 5.3, "retail": 8.9, "stock": 32, "reorder": 10, "shelf": "IMG-05", "desc": "Retractable tape measure in a durable case for quick, accurate measurements.", "img": "/products/0201-tape-measure.png", "created": "2025-06-15"},
    {"sku": "IMG-006", "name": "Pliers", "cat": "hand-tools", "unit": "pc", "cost": 7.1, "retail": 11.9, "stock": 22, "reorder": 8, "shelf": "IMG-06", "desc": "All-purpose pliers with cushioned grips for holding, bending and cutting wire.", "img": "/products/0202-pliers.png", "created": "2025-06-15"},
    {"sku": "IMG-007", "name": "Screws", "cat": "fasteners", "unit": "box", "cost": 2.9, "retail": 4.9, "stock": 55, "reorder": 18, "shelf": "IMG-07", "desc": "Assorted metal screws for general fixing and assembly projects.", "img": "/products/0203-screws.png", "created": "2025-06-15"},
    {"sku": "IMG-008", "name": "Box of nails", "cat": "fasteners", "unit": "box", "cost": 4.1, "retail": 6.9, "stock": 38, "reorder": 12, "shelf": "IMG-08", "desc": "Convenient box of metal nails for woodworking and general repairs.", "img": "/products/0204-box-of-nails.png", "created": "2025-06-15"},
    {"sku": "IMG-009", "name": "Paint roller", "cat": "paint-coatings", "unit": "pc", "cost": 5.9, "retail": 9.9, "stock": 26, "reorder": 8, "shelf": "IMG-09", "desc": "Paint roller with a soft sleeve for smooth coverage on walls and ceilings.", "img": "/products/0301-paint-roller.png", "created": "2025-06-15"},
    {"sku": "IMG-010", "name": "Paintbrush", "cat": "paint-coatings", "unit": "pc", "cost": 4.7, "retail": 7.9, "stock": 30, "reorder": 10, "shelf": "IMG-10", "desc": "Wooden-handled paintbrush for trim, edges and small painting jobs.", "img": "/products/0302-paintbrush.png", "created": "2025-06-15"},
    {"sku": "IMG-011", "name": "Circular saw blade", "cat": "power-tools", "unit": "pc", "cost": 11.9, "retail": 19.9, "stock": 16, "reorder": 5, "shelf": "IMG-11", "desc": "Toothed circular saw blade for making clean cuts in suitable materials.", "img": "/products/0303-circular-saw-blade.png", "created": "2025-06-15"},
    {"sku": "IMG-012", "name": "Spirit level", "cat": "hand-tools", "unit": "pc", "cost": 8.3, "retail": 13.9, "stock": 20, "reorder": 6, "shelf": "IMG-12", "desc": "Lightweight spirit level with easy-to-read vials for horizontal and vertical alignment.", "img": "/products/0304-spirit-level.png", "created": "2025-06-15"},
    {"sku": "IMG-013", "name": "Padlock", "cat": "locks-hardware", "unit": "pc", "cost": 6.5, "retail": 10.9, "stock": 28, "reorder": 9, "shelf": "IMG-13", "desc": "Metal padlock for securing lockers, gates and storage boxes.", "img": "/products/0401-padlock.png", "created": "2025-06-15"},
    {"sku": "IMG-014", "name": "Work gloves", "cat": "safety-workwear", "unit": "pair", "cost": 5.3, "retail": 8.9, "stock": 45, "reorder": 15, "shelf": "IMG-14", "desc": "Protective work gloves with reinforced palms for handling tools and materials.", "img": "/products/0402-work-gloves.png", "created": "2025-06-15"},
    {"sku": "IMG-015", "name": "Door hinge", "cat": "locks-hardware", "unit": "pc", "cost": 3.5, "retail": 5.9, "stock": 60, "reorder": 20, "shelf": "IMG-15", "desc": "Metal door hinge with pre-drilled mounting holes for installation or replacement.", "img": "/products/0403-door-hinge.png", "created": "2025-06-15"},
    {"sku": "IMG-016", "name": "Duct tape", "cat": "adhesives-sealants", "unit": "pc", "cost": 4.1, "retail": 6.9, "stock": 50, "reorder": 16, "shelf": "IMG-16", "desc": "Versatile gray duct tape for temporary repairs, bundling and sealing.", "img": "/products/0404-duct-tape.png", "created": "2025-06-15"},
]

# Branded catalog products (sku, barcode, name, category slug, brand, unit,
# cost, retail, stock, reorder, shelf, description, created).
BRANDED = [
    ("PT-BOS-DR18", "4002395123041", "Bosch GSB 18V-55 Cordless Drill Driver", "power-tools", "Bosch", "pc", 89.9, 139.0, 24, 8, "A1-03", "18V brushless drill driver, 55 Nm torque, 2 batteries + charger included.", "2024-03-12"),
    ("PT-MAK-GR18", "4007817518893", "Makita GR-180L Angle Grinder 180mm", "power-tools", "Makita", "pc", 74.5, 109.9, 15, 6, "A1-05", "1010W angle grinder with soft start and anti-vibration handle.", "2024-02-02"),
    ("PT-DEW-DR20", "0885911234567", "DeWalt DCD796N 20V Brushless Drill", "power-tools", "DeWalt", "pc", 129.0, 189.0, 4, 6, "A1-04", "Compact brushless drill driver, XR flex torque, hammer function.", "2024-05-20"),
    ("PT-EIN-JS18", "4009910123456", "Einhell Power X-Change Jigsaw", "power-tools", "Einhell", "pc", 54.0, 79.9, 11, 5, "A2-01", "18V jigsaw, 280W, 3.200 strokes/min, tool-free blade change.", "2024-06-11"),
    ("PT-BOS-GRD", "4002395998871", "Bosch GDR 18V Impact Driver", "power-tools", "Bosch", "pc", 98.0, 149.0, 0, 5, "A1-06", "18V impact driver, 180 Nm, 3-mode selection.", "2023-11-08"),
    ("HT-STN-HAM", "0808561000001", "Stanley FatMax Claw Hammer 20oz", "hand-tools", "Stanley", "pc", 12.4, 21.9, 42, 12, "B1-02", "Fiberglass shock-reducing handle, magnetic nail starter.", "2023-09-14"),
    ("HT-STN-TAP", "0808561000025", "Stanley 25m Tape Measure", "hand-tools", "Stanley", "pc", 8.2, 14.9, 67, 20, "B1-01", "25m x 19mm tape, dual zero hook, belt clip.", "2023-09-14"),
    ("HT-STN-SCH", "0808563000118", "Stanley Retractable Utility Knife", "hand-tools", "Stanley", "pc", 3.1, 6.5, 120, 30, "B1-01", "Heavy-duty knife with 5 snap-off blades.", "2024-01-22"),
    ("HT-STA-WRN", "0789141901234", "Staedtler Wrench Set 8-19mm (8pc)", "hand-tools", "Stanley", "set", 18.9, 32.9, 18, 8, "B2-03", "Chrome-vanadium combination wrenches, 8-piece set.", "2024-04-03"),
    ("HT-STA-PLR", "0789141905567", "Staedtler Long-Nose Pliers 200mm", "hand-tools", "Stanley", "pc", 6.8, 12.5, 33, 10, "B2-02", "Induction-hardened cutting edges, ergonomic grips.", "2024-04-03"),
    ("HT-SDR-SET", "4006356001234", "Wiha Precision Screwdriver Set 32pc", "hand-tools", "Stanley", "set", 14.2, 24.9, 26, 10, "B2-05", "Insulated 1000V screwdrivers, magnetic tips.", "2024-07-19"),
    ("CM-CEM-25", "8001234000025", "Palmer CEM II 42.5 Cement 25kg", "construction-materials", "Palmer", "pc", 5.9, 8.9, 210, 60, "YARD-1", "General purpose Portland cement for concrete and mortar.", "2023-08-01"),
    ("CM-MOR-25", "8001234000131", "Palmer Mortar M5 Ready-Mix 25kg", "construction-materials", "Palmer", "pc", 4.8, 7.5, 145, 50, "YARD-2", "Pre-mixed dry mortar for brick and block laying.", "2023-08-01"),
    ("CM-BRK-PAL", "8001234000247", "Clay Brick 24x11.5x7.5cm (piece)", "construction-materials", "Palmer", "pc", 0.38, 0.65, 1850, 500, "YARD-3", "Standard facing clay brick, frost resistant.", "2023-08-01"),
    ("CM-DRY-PLT", "5410228001234", "Gypsum Drywall Panel 120x250x12.5", "construction-materials", "Palmer", "pc", 7.9, 11.9, 36, 15, "YARD-4", "Standard plasterboard panel for walls and ceilings.", "2024-02-15"),
    ("CM-CON-20", "8001234000353", "Ready-Mix Concrete B22.5 20kg", "construction-materials", "Palmer", "pc", 3.9, 5.9, 8, 40, "YARD-1", "Bagged concrete for posts, foundations and repairs.", "2023-10-30"),
    ("EL-CAB-25", "5901234123456", "H07V-K 2.5mm2 Copper Cable (100m)", "electrical-supplies", "Legrand", "pc", 42.0, 64.9, 19, 8, "C1-02", "Single-core flexible copper cable, green/yellow earth.", "2024-01-10"),
    ("EL-SOC-DBL", "5901234123463", "Legrand Double Socket 16A with Switch", "electrical-supplies", "Legrand", "pc", 4.6, 8.9, 58, 20, "C1-04", "White flush-mount double socket, child shutter.", "2024-01-10"),
    ("EL-BRK-16", "5901234123470", "Miniature Circuit Breaker 16A C-Curve", "electrical-supplies", "Legrand", "pc", 5.2, 9.5, 44, 15, "C1-05", "1-pole 6kA breaker for lighting circuits.", "2024-03-25"),
    ("EL-LED-B12", "8712345678901", "Philips LED Bulb E27 9W 806lm Warm White", "electrical-supplies", "Philips", "pc", 1.8, 3.9, 230, 60, "C2-01", "Dimmable LED bulb, 2700K, class A++ energy rating.", "2023-12-05"),
    ("EL-LED-STR", "8712345678918", "Philips LED Strip 5m RGB + Remote", "electrical-supplies", "Philips", "pc", 18.5, 34.9, 12, 6, "C2-03", "Color-changing LED strip with adhesive backing and IR remote.", "2024-05-02"),
    ("PL-PPE-32", "8012345000032", "PPR Pipe 32mm PN20 (1m)", "plumbing", "Grohe", "m", 2.9, 4.9, 85, 30, "D1-01", "Green polypropylene cold/hot water pipe.", "2023-09-27"),
    ("PL-ELB-32", "8012345000148", "PPR Elbow 90 deg 32mm", "plumbing", "Grohe", "pc", 1.1, 2.2, 140, 40, "D1-02", "Fusion elbow fitting for 32mm PPR pipe.", "2023-09-27"),
    ("PL-TAP-KT", "8012345000254", "Grohe Eurosmart Basin Mixer Tap", "plumbing", "Grohe", "pc", 48.0, 79.9, 9, 4, "D2-01", "Single-lever chrome basin tap with ceramic cartridge.", "2024-02-20"),
    ("PL-VLV-GB", "8012345000360", 'Brass Ball Valve 1/2" Full Bore', "plumbing", "Grohe", "pc", 6.4, 11.9, 27, 10, "D1-05", "Chrome-plated brass ball valve with lever handle.", "2024-02-20"),
    ("PL-SEAL-PT", "8012345000476", "PTFE Thread Seal Tape 12mm x 12m", "plumbing", "Grohe", "pc", 0.4, 1.2, 310, 80, "D1-06", "White PTFE tape for threaded pipe joints.", "2023-09-27"),
    ("PT-SIK-WHT", "8712345111111", "Sikkens S40 Interior Wall Paint White 9L", "paint-coatings", "Sikkens", "pc", 38.0, 59.9, 16, 6, "E1-01", "Matte, washable and scuff-resistant interior paint.", "2024-03-08"),
    ("PT-SIK-PRM", "8712345111128", "Sikkens Primer Undercoat 2.5L", "paint-coatings", "Sikkens", "pc", 16.5, 26.9, 14, 6, "E1-02", "Multi-surface primer for interior walls and ceilings.", "2024-03-08"),
    ("PT-WAG-SPR", "0746754001234", "Wagner Paint Sprayer Control CS-3200", "paint-coatings", "Wagner", "pc", 52.0, 84.9, 5, 3, "E2-01", "HVLP spray gun with 1.8mm nozzle, for walls and furniture.", "2024-06-21"),
    ("PT-BRH-70", "8712345111135", "Professional Paint Brush 70mm", "paint-coatings", "Sikkens", "pc", 4.2, 7.9, 48, 15, "E1-05", "Synthetic bristles for water-based and solvent paints.", "2023-11-16"),
    ("PT-ROL-SET", "8712345111142", "Roller Kit 250mm + Tray + Pole", "paint-coatings", "Wagner", "set", 8.9, 15.9, 31, 12, "E1-06", "Medium-pile roller for smooth walls, includes 1.5m pole.", "2023-11-16"),
    ("FS-SCR-35", "4012345000035", "Wood Screws 3.5x40mm Box 500pc", "fasteners", "Stanley", "box", 4.8, 8.5, 72, 25, "F1-01", "Countersunk Torx wood screws, zinc plated.", "2023-10-05"),
    ("FS-SCR-DBL", "4012345000141", "Drywall Screws 3.5x35mm Box 1000pc", "fasteners", "Stanley", "box", 3.9, 6.9, 95, 30, "F1-02", "Fine-thread black phosphate drywall screws.", "2023-10-05"),
    ("FS-ANR-10", "4012345000257", "Rawlplug Anchor 10x60mm (pack 50)", "fasteners", "Stanley", "box", 5.6, 9.9, 54, 20, "F1-04", "Nylon wall plugs with screws for masonry.", "2024-01-30"),
    ("FS-BLT-M8", "4012345000363", "Hex Bolt M8x50mm Gr 8.8 (pack 25)", "fasteners", "Stanley", "box", 7.2, 12.9, 38, 12, "F2-01", "Zinc-plated hex bolts with nuts and washers.", "2024-01-30"),
    ("FS-NIL-60", "4012345000479", "Steel Nails 3.0x60mm 1kg", "fasteners", "Stanley", "pc", 2.1, 3.9, 3, 15, "F2-03", "Bright steel common nails for framing and carpentry.", "2023-10-05"),
    ("GD-SHO-CL", "4007817001234", "Gardena Classic Shovel Stainless Steel", "gardening", "Gardena", "pc", 14.8, 24.9, 21, 8, "G1-02", "Ergonomic softgrip handle, stainless blade.", "2024-04-18"),
    ("GD-HOS-20", "4007817001241", "Gardena Comfort Hose 20mm x 25m", "gardening", "Gardena", "pc", 32.0, 52.9, 10, 5, "G1-04", "Kink-proof reinforced garden hose with connectors.", "2024-04-18"),
    ("GD-PRU-10", "4007817001258", "Pruning Shears Bypass 21cm", "gardening", "Gardena", "pc", 9.4, 16.9, 28, 10, "G1-01", "Bypass secateurs with cushion stop and safety lock.", "2023-12-12"),
    ("GD-SOIL-50", "8012345999991", "Universal Potting Soil 50L", "gardening", "Gardena", "pc", 4.5, 7.9, 64, 20, "G2-01", "Peat-free blend with perlite for repotting.", "2024-03-30"),
    ("AD-SIL-TR", "4002395333311", "Bosch Silicone Sealant Transparent 310ml", "adhesives-sealants", "Bosch", "pc", 3.4, 6.5, 88, 30, "H1-02", "Neutral-curing silicone for bathroom and kitchen.", "2024-02-08"),
    ("AD-EPO-2K", "4002395333328", "2-Part Epoxy Adhesive 5min 20g", "adhesives-sealants", "Bosch", "pc", 2.8, 5.9, 46, 15, "H1-03", "High-strength gap-filling epoxy for metal, wood, ceramic.", "2024-02-08"),
    ("AD-PU-FO", "4002395333335", "Polyurethane Foam Gun 750ml", "adhesives-sealants", "Bosch", "pc", 5.1, 9.5, 22, 10, "H1-04", "Expanding foam sealant for gaps around frames and pipes.", "2023-11-29"),
    ("AD-TAP-DB", "4212345001234", "Double-Sided Carpet Tape 50mm x 10m", "adhesives-sealants", "Stanley", "pc", 1.9, 3.9, 57, 20, "H1-06", "Strong tissue tape for rugs, trim and mounting.", "2023-11-29"),
    ("SF-GLV-CUT", "8412345000031", "Cut-Resistant Gloves Level 5 (pair)", "safety-workwear", "Stanley", "pc", 4.6, 8.9, 63, 20, "S1-02", "HPPE gloves with nitrile coating, EN388 level X.", "2024-05-14"),
    ("SF-GGL-SMK", "8412345000147", "Safety Goggles Anti-Fog Smoke", "safety-workwear", "Stanley", "pc", 2.9, 5.9, 74, 25, "S1-03", "Indirect-vent goggles, EN166 1F certified.", "2024-05-14"),
    ("SF-MSK-FF2", "8412345000253", "FFP2 Respirator Mask (pack 5)", "safety-workwear", "Stanley", "box", 6.8, 12.9, 41, 15, "S1-04", "Foldable FFP2 masks with adjustable nose clip.", "2023-10-19"),
    ("SF-HLM-WHT", "8412345000369", "Construction Helmet White EN397", "safety-workwear", "Stanley", "pc", 8.2, 14.9, 17, 8, "S1-01", "ABS helmet with 6-point ratchet adjustment.", "2023-10-19"),
]


# ---------------------------------------------------------------------------
# 3. SEED HELPERS
# ---------------------------------------------------------------------------

def _already_seeded(cur, marker):
    cur.execute("SELECT 1 FROM seed_log WHERE marker = %s", (marker,))
    return cur.fetchone() is not None


def _mark_seeded(cur, marker, details):
    cur.execute(
        "INSERT INTO seed_log (marker, details) VALUES (%s, %s::jsonb) "
        "ON CONFLICT (marker) DO NOTHING",
        (marker, json.dumps(details)),
    )


def _seed_reference(cur):
    for code, name, kind, decimals in UNITS:
        cur.execute(
            "INSERT INTO units_of_measure (code, name, kind, decimals) "
            "VALUES (%s, %s, %s, %s) ON CONFLICT (code) DO NOTHING",
            (code, name, kind, decimals),
        )
    for key, name, desc, is_system in ROLES:
        cur.execute(
            "INSERT INTO roles (key, name, description, is_system) "
            "VALUES (%s, %s, %s, %s) ON CONFLICT (key) DO NOTHING",
            (key, name, desc, is_system),
        )
    for key, desc in PERMISSIONS:
        cur.execute(
            "INSERT INTO permissions (key, description) VALUES (%s, %s) "
            "ON CONFLICT (key) DO NOTHING",
            (key, desc),
        )
    for role_key, perm_keys in ROLE_GRANTS.items():
        for perm_key in perm_keys:
            cur.execute(
                "INSERT INTO role_permissions (role_id, permission_id) "
                "SELECT r.id, p.id FROM roles r, permissions p "
                "WHERE r.key = %s AND p.key = %s ON CONFLICT DO NOTHING",
                (role_key, perm_key),
            )
    for code, name, is_default, address in WAREHOUSES:
        cur.execute(
            "INSERT INTO warehouses (code, name, is_default, address) "
            "VALUES (%s, %s, %s, %s) ON CONFLICT (code) DO NOTHING",
            (code, name, is_default, address),
        )


def _seed_taxonomy(cur):
    for name, slug, desc, sort_order in CATEGORIES:
        cur.execute(
            "INSERT INTO product_categories (name, slug, description, sort_order) "
            "VALUES (%s, %s, %s, %s) "
            "ON CONFLICT (slug) WHERE deleted_at IS NULL DO NOTHING",
            (name, slug, desc, sort_order),
        )
    for name, country, website in BRANDS:
        cur.execute(
            "INSERT INTO brands (name, country, website) VALUES (%s, %s, %s) "
            "ON CONFLICT (name) WHERE deleted_at IS NULL DO NOTHING",
            (name, country, website),
        )


def _insert_product(cur, *, sku, name, cat_slug, brand_name, unit_code,
                    cost, retail, stock, reorder, shelf, desc, created,
                    tax_rate=22.0, is_sample=False, image_url=None, barcode=None):
    """Insert one product + its single variant + optional image/barcode +
    inventory row + opening movement. Returns the new variant id."""
    cur.execute("SELECT id FROM product_categories WHERE slug = %s", (cat_slug,))
    cat_id = cur.fetchone()[0]

    brand_id = None
    if brand_name:
        cur.execute("SELECT id FROM brands WHERE name = %s", (brand_name,))
        row = cur.fetchone()
        brand_id = row[0] if row else None

    cur.execute("SELECT id FROM units_of_measure WHERE code = %s", (unit_code,))
    uom_id = cur.fetchone()[0]

    cur.execute("SELECT id FROM warehouses WHERE code = 'STORE'")
    warehouse_id = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO products (name, description, category_id, brand_id, "
        "tax_rate, is_sample_data, created_at) VALUES (%s, %s, %s, %s, %s, %s, %s) "
        "RETURNING id",
        (name, desc, cat_id, brand_id, tax_rate, is_sample, date.fromisoformat(created)),
    )
    product_id = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO product_variants (product_id, sku, uom_id, cost_price, "
        "retail_price, reorder_point, shelf_location) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
        (product_id, sku, uom_id, cost, retail, reorder, shelf),
    )
    variant_id = cur.fetchone()[0]

    if image_url:
        cur.execute(
            "INSERT INTO product_images (product_id, url, alt_text, sort_order, is_primary) "
            "VALUES (%s, %s, %s, 0, TRUE)",
            (product_id, image_url, name),
        )
    if barcode:
        cur.execute(
            "INSERT INTO barcodes (variant_id, code, symbology, is_primary, status) "
            "VALUES (%s, %s, 'EAN13', TRUE, 'active') ON CONFLICT (code) DO NOTHING",
            (variant_id, barcode),
        )

    cur.execute(
        "INSERT INTO inventory (warehouse_id, variant_id, qty_on_hand) "
        "VALUES (%s, %s, %s) ON CONFLICT (warehouse_id, variant_id) DO NOTHING",
        (warehouse_id, variant_id, stock),
    )
    if stock and stock > 0:
        cur.execute(
            "INSERT INTO inventory_movements (warehouse_id, variant_id, movement_type, "
            "qty, unit_cost, note) VALUES (%s, %s, 'adjustment', %s, %s, %s)",
            (warehouse_id, variant_id, stock, cost, "Opening stock balance (seed)"),
        )
    return variant_id


def _seed_image_tools(cur):
    for t in IMAGE_TOOLS:
        _insert_product(
            cur,
            sku=t["sku"], name=t["name"], cat_slug=t["cat"], brand_name=None,
            unit_code=t["unit"], cost=t["cost"], retail=t["retail"],
            stock=t["stock"], reorder=t["reorder"], shelf=t["shelf"],
            desc=t["desc"], created=t["created"], is_sample=True,
            image_url=t["img"], barcode=None,
        )


def _seed_step8(cur):
    """Step 8: extra units, sample discount rules and alternative codes.

    Runs under its own seed marker so databases that already executed the
    `reference` batch still receive the new units. Every insert is guarded by
    ON CONFLICT, so re-running is a no-op.
    """
    for code, name, kind, decimals in EXTRA_UNITS:
        cur.execute(
            "INSERT INTO units_of_measure (code, name, kind, decimals) "
            "VALUES (%s, %s, %s, %s) ON CONFLICT (code) DO NOTHING",
            (code, name, kind, decimals),
        )
    for name, desc, kind, amount, min_qty, cat_slug, brand_name in DISCOUNT_RULES:
        category_id = None
        if cat_slug:
            cur.execute(
                "SELECT id FROM product_categories WHERE slug = %s", (cat_slug,)
            )
            row = cur.fetchone()
            category_id = row[0] if row else None
        brand_id = None
        if brand_name:
            cur.execute("SELECT id FROM brands WHERE name = %s", (brand_name,))
            row = cur.fetchone()
            brand_id = row[0] if row else None
        cur.execute(
            "INSERT INTO discount_rules (name, description, kind, amount, "
            "min_qty, category_id, brand_id) VALUES (%s, %s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (name) DO NOTHING",
            (name, desc, kind, amount, min_qty, category_id, brand_id),
        )
    for sku, code, kind, label in ALT_CODES:
        cur.execute(
            "SELECT v.id FROM product_variants v WHERE v.sku = %s "
            "AND v.deleted_at IS NULL",
            (sku,),
        )
        row = cur.fetchone()
        if not row:
            continue
        cur.execute(
            "INSERT INTO product_alt_codes (variant_id, code, kind, label) "
            "VALUES (%s, %s, %s, %s) ON CONFLICT (code) DO NOTHING",
            (row[0], code, kind, label),
        )


# ---------------------------------------------------------------------------
# Partners seed data (Step 10): customers, suppliers and a small amount of
# transaction history so purchase-history / total-spending / supplied-product
# aggregations have realistic data to compute over.
# ---------------------------------------------------------------------------

PARTNER_CUSTOMERS = [
    {
        "code": "C-1001", "name": "Edilizia Rossi S.r.l.",
        "customer_type": "trade", "vat_number": "IT07123450175",
        "email": "acquisti@ediliziarossi.example", "phone": "+39 030 2114455",
        "credit_limit": 5000, "balance": 1250.50, "tax_rate_default": 22,
        "notes": "Main contractor for residential renovations. Monthly invoicing via SdI; always quote the e-invoice reference.",
        "contacts": [
            {"name": "Giulia Rossi", "role": "Owner",
             "email": "giulia.rossi@ediliziarossi.example",
             "phone": "+39 335 1122334", "is_primary": True},
            {"name": "Paolo Neri", "role": "Purchasing",
             "email": "paolo.neri@ediliziarossi.example",
             "phone": "+39 335 7788990", "is_primary": False},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Via delle Industrie 14",
             "city": "Brescia", "postal_code": "25125", "country": "IT",
             "is_primary": True},
            {"address_type": "shipping", "line1": "Via delle Industrie 14",
             "city": "Brescia", "postal_code": "25125", "country": "IT",
             "is_primary": False},
        ],
    },
    {
        "code": "C-1002", "name": "Giulia Ferrari", "customer_type": "retail",
        "email": "giulia.ferrari@example.com", "phone": "+39 340 5551234",
        "credit_limit": 0, "balance": 0, "tax_rate_default": 22,
        "notes": "Weekend DIY customer. Prefers cash payment and picks up in store.",
        "contacts": [
            {"name": "Giulia Ferrari", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Via Verdi 8",
             "city": "Brescia", "postal_code": "25121", "country": "IT",
             "is_primary": True},
        ],
    },
    {
        "code": "C-1003", "name": "Impianti Bianchi S.n.c.",
        "customer_type": "trade", "vat_number": "IT08234560176",
        "email": "segreteria@impiantibianchi.example", "phone": "+39 030 3322110",
        "credit_limit": 3000, "balance": 0, "tax_rate_default": 22,
        "notes": "Plumbing and heating contractor. Bulk pricing on pipes and fittings.",
        "contacts": [
            {"name": "Luca Bianchi", "role": "Technical director",
             "email": "luca.bianchi@impiantibianchi.example",
             "phone": "+39 333 4455667", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Strada degli Artigiani 22",
             "city": "Rovato", "postal_code": "25030", "country": "IT",
             "is_primary": True},
        ],
    },
    {
        "code": "C-1004", "name": "Marco Conti", "customer_type": "retail",
        "email": "marco.conti@example.com", "phone": "+39 328 9998877",
        "credit_limit": 200, "balance": 45.00, "tax_rate_default": 22,
        "notes": "Runs a small paint shop in the city centre; buys rollers, brushes and tape regularly.",
        "contacts": [
            {"name": "Marco Conti", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Via Mazzini 3",
             "city": "Brescia", "postal_code": "25122", "country": "IT",
             "is_primary": True},
        ],
    },
    {
        "code": "C-1005", "name": "Costruzioni Esagono S.p.A.",
        "customer_type": "contractor", "vat_number": "IT09345670177",
        "email": "acquisti@esagonocostruzioni.example",
        "phone": "+39 030 6677889",
        "credit_limit": 10000, "balance": 0, "tax_rate_default": 22,
        "notes": "Large construction company. Framework agreement for site deliveries in the Brescia area.",
        "contacts": [
            {"name": "Sara Galimberti", "role": "Purchasing manager",
             "email": "sara.galimberti@esagonocostruzioni.example",
             "phone": "+39 340 2233445", "is_primary": True},
            {"name": "Davide Fontana", "role": "Site manager",
             "email": "davide.fontana@esagonocostruzioni.example",
             "phone": "+39 340 6677880", "is_primary": False},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Zona Industriale 45",
             "city": "Brescia", "postal_code": "25123", "country": "IT",
             "is_primary": True},
            {"address_type": "shipping", "line1": "Cantiere Edificio Nord, Via Europa 100",
             "city": "Brescia", "postal_code": "25124", "country": "IT",
             "is_primary": False},
        ],
    },
    {
        "code": "C-1006", "name": "Laura Moretti", "customer_type": "retail",
        "email": "laura.moretti@example.com", "phone": "+39 347 1234567",
        "credit_limit": 0, "balance": 0, "tax_rate_default": 22,
        "notes": None,
        "contacts": [
            {"name": "Laura Moretti", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Piazza della Liberta 12",
             "city": "Desenzano del Garda", "postal_code": "25015",
             "country": "IT", "is_primary": True},
        ],
    },
]

PARTNER_SUPPLIERS = [
    {
        "code": "S-2001", "name": "Bosch Italia S.p.A.",
        "vat_number": "IT01234560041", "email": "ordini@bosch-italia.example",
        "phone": "+39 02 1234567", "payment_terms": "30 days",
        "lead_time_days": 7,
        "notes": "Power tools and adhesives. Dedicated account manager for Lombardy; quarterly price list updates.",
        "contacts": [
            {"name": "Elena Colombo", "role": "Account manager",
             "email": "elena.colombo@bosch-italia.example",
             "phone": "+39 335 8899001", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Via Enrico Fermi 1",
             "city": "Rozzano (MI)", "postal_code": "20089", "country": "IT",
             "is_primary": True},
        ],
    },
    {
        "code": "S-2002", "name": "Makita Europe B.V.",
        "email": "orders@makita-europe.example", "phone": "+31 30 1234567",
        "payment_terms": "45 days", "lead_time_days": 14,
        "notes": "EU central warehouse; shipments consolidated through the Brescia hub. Minimum order applies.",
        "contacts": [
            {"name": "Jan de Vries", "role": "Export sales",
             "email": "jan.devries@makita-europe.example",
             "phone": "+31 30 7654321", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Utrechtseweg 10",
             "city": "Utrecht", "postal_code": "3512 NL", "country": "NL",
             "is_primary": True},
        ],
    },
    {
        "code": "S-2003", "name": "Stanley Works Italia S.r.l.",
        "vat_number": "IT03456780162",
        "email": "vendite@stanley-italia.example", "phone": "+39 030 1234567",
        "payment_terms": "30 days", "lead_time_days": 5,
        "notes": "Hand tools and fasteners. Fast replenishment; minimum order 500 EUR.",
        "contacts": [
            {"name": "Roberto Esposito", "role": "Sales representative",
             "email": "roberto.esposito@stanley-italia.example",
             "phone": "+39 333 2244668", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Via dell'Artigianato 9",
             "city": "Brescia", "postal_code": "25125", "country": "IT",
             "is_primary": True},
        ],
    },
    {
        "code": "S-2004", "name": "Palmer Cementi S.p.A.",
        "vat_number": "IT04567890123", "email": "ordini@palmercementi.example",
        "phone": "+39 059 123456", "payment_terms": "60 days",
        "lead_time_days": 3,
        "notes": "Cement, mortar and construction materials. Pallet deliveries to the yard; forklift unloading only.",
        "contacts": [
            {"name": "Anna Ferri", "role": "Orders desk",
             "email": "anna.ferri@palmercementi.example",
             "phone": "+39 059 123457", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Via del Cemento 5",
             "city": "Carpi (MO)", "postal_code": "41012", "country": "IT",
             "is_primary": True},
        ],
    },
    {
        "code": "S-2005", "name": "Grohe Italia S.r.l.",
        "vat_number": "IT05678901234", "email": "trade@grohe-italia.example",
        "phone": "+39 02 9876543", "payment_terms": "30 days",
        "lead_time_days": 10,
        "notes": "Plumbing fixtures and fittings. Trade counter by appointment; special orders 2-3 weeks.",
        "contacts": [
            {"name": "Marco Sala", "role": "Trade counter",
             "email": "marco.sala@grohe-italia.example",
             "phone": "+39 02 9876544", "is_primary": True},
        ],
        "addresses": [
            {"address_type": "billing", "line1": "Via della Meridiana 3",
             "city": "Milano", "postal_code": "20146", "country": "IT",
             "is_primary": True},
        ],
    },
]

# Sample completed sales (history for customer purchase-history / spending).
PARTNER_SALES = [
    {
        "number": "SO-2025-00001", "customer_code": "C-1001",
        "sold_at": "2025-11-12T09:24:00+01:00", "payment": "card",
        "note": "Site materials for the Rovato renovation.",
        "items": [
            {"sku": "PT-BOS-DR18", "qty": 2, "unit_price": 139.00},
            {"sku": "HT-STN-HAM", "qty": 4, "unit_price": 21.90},
        ],
    },
    {
        "number": "SO-2025-00002", "customer_code": "C-1002",
        "sold_at": "2025-11-18T16:05:00+01:00", "payment": "cash",
        "note": None,
        "items": [
            {"sku": "IMG-001", "qty": 1, "unit_price": 14.90},
            {"sku": "FS-SCR-35", "qty": 2, "unit_price": 8.50},
        ],
    },
    {
        "number": "SO-2025-00003", "customer_code": "C-1003",
        "sold_at": "2025-12-02T11:40:00+01:00", "payment": "transfer",
        "note": "Plumbing fixtures for the new build in Rovato — 5% trade discount on sockets.",
        "items": [
            {"sku": "PL-TAP-KT", "qty": 1, "unit_price": 79.90},
            {"sku": "EL-SOC-DBL", "qty": 6, "unit_price": 8.90,
             "discount_pct": 5},
        ],
    },
]

# Sample purchase orders (history for supplier purchase-history and the
# supplied-product associations). The first one carries a completed receipt.
PARTNER_POS = [
    {
        "number": "PO-2025-00001", "supplier_code": "S-2001",
        "status": "received",
        "ordered_at": "2025-10-20T08:30:00+02:00",
        "expected_date": "2025-10-27",
        "note": "Q4 replenishment — power tools and sealants.",
        "items": [
            {"sku": "PT-BOS-DR18", "qty": 20, "qty_received": 20,
             "unit_cost": 89.90},
            {"sku": "AD-SIL-TR", "qty": 50, "qty_received": 50,
             "unit_cost": 3.40},
        ],
        "receipt": {
            "number": "GR-2025-00001",
            "received_at": "2025-10-27T10:15:00+02:00",
            "status": "completed",
            "note": "Complete delivery, 2 pallets.",
        },
    },
    {
        "number": "PO-2025-00002", "supplier_code": "S-2003",
        "status": "ordered",
        "ordered_at": "2025-12-05T09:00:00+01:00",
        "expected_date": "2025-12-10",
        "note": "Hand tools replenishment.",
        "items": [
            {"sku": "HT-STN-HAM", "qty": 40, "qty_received": 0,
             "unit_cost": 12.40},
            {"sku": "HT-STN-TAP", "qty": 30, "qty_received": 0,
             "unit_cost": 8.20},
        ],
        "receipt": None,
    },
]


def _partner_line(qty, unit_price, discount_pct, tax_rate):
    """Compute (line_subtotal, line_tax, line_total) for a sale line."""
    qty = Decimal(str(qty))
    unit_price = Decimal(str(unit_price))
    discount_pct = Decimal(str(discount_pct or 0))
    tax_rate = Decimal(str(tax_rate if tax_rate is not None else 22))
    line_sub = (qty * unit_price
                * (Decimal(1) - discount_pct / Decimal(100))
                ).quantize(Decimal("0.01"))
    line_tax = (line_sub * tax_rate / Decimal(100)).quantize(Decimal("0.01"))
    return line_sub, line_tax, line_sub + line_tax


def _seed_partners(cur):
    """Step 10: sample customers, suppliers and transaction history.

    Marker-guarded (`partners`) and individually idempotent: partner headers
    use ON CONFLICT guards, child rows use WHERE NOT EXISTS, so re-running the
    batch never duplicates data.
    """
    cur.execute("SELECT id FROM warehouses WHERE code = 'STORE'")
    row = cur.fetchone()
    warehouse_id = row[0] if row else None

    # -- customers + contacts + addresses ----------------------------------
    for c in PARTNER_CUSTOMERS:
        cur.execute(
            "INSERT INTO customers (code, customer_type, name, vat_number, "
            "email, phone, credit_limit, balance, tax_rate_default, notes) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (code) WHERE deleted_at IS NULL DO NOTHING",
            (c["code"], c["customer_type"], c["name"], c.get("vat_number"),
             c.get("email"), c.get("phone"), c.get("credit_limit", 0),
             c.get("balance", 0), c.get("tax_rate_default", 22),
             c.get("notes")),
        )
        cur.execute("SELECT id FROM customers WHERE code = %s", (c["code"],))
        customer_id = cur.fetchone()[0]
        for contact in c.get("contacts", []):
            cur.execute(
                "INSERT INTO contacts (customer_id, name, role, email, phone, "
                "is_primary) SELECT %s, %s, %s, %s, %s, %s WHERE NOT EXISTS "
                "(SELECT 1 FROM contacts WHERE customer_id = %s AND name = %s)",
                (customer_id, contact["name"], contact.get("role"),
                 contact.get("email"), contact.get("phone"),
                 contact.get("is_primary", False), customer_id,
                 contact["name"]),
            )
        for addr in c.get("addresses", []):
            cur.execute(
                "INSERT INTO addresses (customer_id, address_type, line1, "
                "line2, city, postal_code, country, is_primary) "
                "SELECT %s, %s, %s, %s, %s, %s, %s, %s WHERE NOT EXISTS "
                "(SELECT 1 FROM addresses WHERE customer_id = %s "
                " AND address_type = %s AND line1 = %s)",
                (customer_id, addr["address_type"], addr["line1"],
                 addr.get("line2"), addr["city"], addr["postal_code"],
                 addr.get("country", "IT"), addr.get("is_primary", False),
                 customer_id, addr["address_type"], addr["line1"]),
            )

    # -- suppliers + contacts + addresses ----------------------------------
    for s in PARTNER_SUPPLIERS:
        cur.execute(
            "INSERT INTO suppliers (code, name, vat_number, email, phone, "
            "payment_terms, lead_time_days, notes) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (code) WHERE deleted_at IS NULL DO NOTHING",
            (s["code"], s["name"], s.get("vat_number"), s.get("email"),
             s.get("phone"), s.get("payment_terms"), s.get("lead_time_days"),
             s.get("notes")),
        )
        cur.execute("SELECT id FROM suppliers WHERE code = %s", (s["code"],))
        supplier_id = cur.fetchone()[0]
        for contact in s.get("contacts", []):
            cur.execute(
                "INSERT INTO contacts (supplier_id, name, role, email, phone, "
                "is_primary) SELECT %s, %s, %s, %s, %s, %s WHERE NOT EXISTS "
                "(SELECT 1 FROM contacts WHERE supplier_id = %s AND name = %s)",
                (supplier_id, contact["name"], contact.get("role"),
                 contact.get("email"), contact.get("phone"),
                 contact.get("is_primary", False), supplier_id,
                 contact["name"]),
            )
        for addr in s.get("addresses", []):
            cur.execute(
                "INSERT INTO addresses (supplier_id, address_type, line1, "
                "line2, city, postal_code, country, is_primary) "
                "SELECT %s, %s, %s, %s, %s, %s, %s, %s WHERE NOT EXISTS "
                "(SELECT 1 FROM addresses WHERE supplier_id = %s "
                " AND address_type = %s AND line1 = %s)",
                (supplier_id, addr["address_type"], addr["line1"],
                 addr.get("line2"), addr["city"], addr["postal_code"],
                 addr.get("country", "IT"), addr.get("is_primary", False),
                 supplier_id, addr["address_type"], addr["line1"]),
            )

    # -- sample completed sales --------------------------------------------
    for sale in PARTNER_SALES:
        cur.execute(
            "SELECT id FROM customers WHERE code = %s", (sale["customer_code"],)
        )
        row = cur.fetchone()
        if not row:
            continue
        customer_id = row[0]
        subtotal = Decimal("0")
        discount_total = Decimal("0")
        tax_total = Decimal("0")
        computed = []
        for item in sale["items"]:
            cur.execute(
                "SELECT v.id, p.name FROM product_variants v "
                "JOIN products p ON p.id = v.product_id WHERE v.sku = %s",
                (item["sku"],),
            )
            vrow = cur.fetchone()
            if not vrow:
                continue
            variant_id, product_name = vrow
            line_sub, line_tax, line_total = _partner_line(
                item["qty"], item["unit_price"], item.get("discount_pct"),
                item.get("tax_rate"))
            computed.append((variant_id, product_name, item, line_sub,
                             line_tax, line_total))
            subtotal += line_sub
            discount_total += (Decimal(str(item["qty"]))
                               * Decimal(str(item["unit_price"]))
                               * Decimal(str(item.get("discount_pct") or 0))
                               / Decimal(100)).quantize(Decimal("0.01"))
            tax_total += line_tax
        total = subtotal + tax_total
        cur.execute(
            "INSERT INTO sales (number, sold_at, customer_id, warehouse_id, "
            "status, subtotal, discount_total, tax_total, total, note) "
            "VALUES (%s, %s, %s, %s, 'completed', %s, %s, %s, %s, %s) "
            "ON CONFLICT (number) DO NOTHING",
            (sale["number"], sale["sold_at"], customer_id, warehouse_id,
             subtotal, discount_total, tax_total, total, sale.get("note")),
        )
        cur.execute("SELECT id FROM sales WHERE number = %s", (sale["number"],))
        sale_id = cur.fetchone()[0]
        for variant_id, product_name, item, line_sub, line_tax, line_total \
                in computed:
            cur.execute(
                "INSERT INTO sale_items (sale_id, variant_id, product_name, "
                "sku, qty, unit_price, discount_pct, tax_rate, line_subtotal, "
                "line_tax, line_total) "
                "SELECT %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s "
                "WHERE NOT EXISTS (SELECT 1 FROM sale_items WHERE sale_id = %s "
                " AND variant_id = %s)",
                (sale_id, variant_id, product_name, item["sku"], item["qty"],
                 item["unit_price"], item.get("discount_pct", 0),
                 item.get("tax_rate", 22), line_sub, line_tax, line_total,
                 sale_id, variant_id),
            )
        cur.execute(
            "INSERT INTO sale_payments (sale_id, method, amount, paid_at) "
            "SELECT %s, %s, %s, %s WHERE NOT EXISTS "
            "(SELECT 1 FROM sale_payments WHERE sale_id = %s)",
            (sale_id, sale["payment"], total, sale["sold_at"], sale_id),
        )

    # -- sample purchase orders (+ one completed receipt) -------------------
    for po in PARTNER_POS:
        cur.execute(
            "SELECT id FROM suppliers WHERE code = %s", (po["supplier_code"],)
        )
        row = cur.fetchone()
        if not row:
            continue
        supplier_id = row[0]
        subtotal = Decimal("0")
        computed = []
        for item in po["items"]:
            cur.execute(
                "SELECT v.id, p.name FROM product_variants v "
                "JOIN products p ON p.id = v.product_id WHERE v.sku = %s",
                (item["sku"],),
            )
            vrow = cur.fetchone()
            if not vrow:
                continue
            variant_id, product_name = vrow
            line_total = (Decimal(str(item["qty"]))
                          * Decimal(str(item["unit_cost"]))
                          ).quantize(Decimal("0.01"))
            computed.append((variant_id, product_name, item, line_total))
            subtotal += line_total
        tax_total = (subtotal * Decimal(22) / Decimal(100)
                     ).quantize(Decimal("0.01"))
        total = subtotal + tax_total
        cur.execute(
            "INSERT INTO purchase_orders (number, supplier_id, warehouse_id, "
            "status, ordered_at, expected_date, subtotal, tax_total, total, "
            "note) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (number) DO NOTHING",
            (po["number"], supplier_id, warehouse_id, po["status"],
             po["ordered_at"], po.get("expected_date"), subtotal, tax_total,
             total, po.get("note")),
        )
        cur.execute(
            "SELECT id FROM purchase_orders WHERE number = %s", (po["number"],)
        )
        po_id = cur.fetchone()[0]
        po_item_ids = {}
        for variant_id, product_name, item, line_total in computed:
            cur.execute(
                "INSERT INTO purchase_order_items (po_id, variant_id, "
                "product_name, sku, qty_ordered, qty_received, unit_cost, "
                "line_total) SELECT %s, %s, %s, %s, %s, %s, %s, %s "
                "WHERE NOT EXISTS (SELECT 1 FROM purchase_order_items "
                " WHERE po_id = %s AND variant_id = %s)",
                (po_id, variant_id, product_name, item["sku"], item["qty"],
                 item.get("qty_received", 0), item["unit_cost"], line_total,
                 po_id, variant_id),
            )
            cur.execute(
                "SELECT id FROM purchase_order_items WHERE po_id = %s "
                "AND variant_id = %s", (po_id, variant_id),
            )
            po_item_ids[variant_id] = cur.fetchone()[0]
        receipt = po.get("receipt")
        if receipt:
            cur.execute(
                "INSERT INTO goods_receipts (number, purchase_order_id, "
                "supplier_id, warehouse_id, status, received_at, note) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s) "
                "ON CONFLICT (number) DO NOTHING",
                (receipt["number"], po_id, supplier_id, warehouse_id,
                 receipt.get("status", "completed"), receipt["received_at"],
                 receipt.get("note")),
            )
            cur.execute(
                "SELECT id FROM goods_receipts WHERE number = %s",
                (receipt["number"],),
            )
            receipt_id = cur.fetchone()[0]
            for variant_id, product_name, item, line_total in computed:
                cur.execute(
                    "INSERT INTO goods_receipt_items (receipt_id, po_item_id, "
                    "variant_id, product_name, qty, unit_cost, line_total) "
                    "SELECT %s, %s, %s, %s, %s, %s, %s WHERE NOT EXISTS "
                    "(SELECT 1 FROM goods_receipt_items WHERE receipt_id = %s "
                    " AND variant_id = %s)",
                    (receipt_id, po_item_ids.get(variant_id), variant_id,
                     product_name, item["qty"], item["unit_cost"], line_total,
                     receipt_id, variant_id),
                )


def _seed_branded(cur):
    for (sku, barcode, name, cat_slug, brand, unit, cost, retail,
         stock, reorder, shelf, desc, created) in BRANDED:
        _insert_product(
            cur,
            sku=sku, name=name, cat_slug=cat_slug, brand_name=brand,
            unit_code=unit, cost=cost, retail=retail, stock=stock,
            reorder=reorder, shelf=shelf, desc=desc, created=created,
            is_sample=False, image_url=None, barcode=barcode,
        )


# ---------------------------------------------------------------------------
# 4. REQUEST HANDLING HELPERS (docs/backend-conventions.md §5, §8, §10)
# ---------------------------------------------------------------------------

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}


def _log(message):
    """Structured stdout logging; captured by the platform for ops logs."""
    print("[setup/database] {}".format(message), flush=True)


def ok(data):
    return {"success": True, "data": data, "error": None}


def fail(error):
    return {"success": False, "data": {}, "error": str(error)}


def _validated_args(args):
    """Validate the incoming request.

    setup/database takes no business parameters; it accepts an optional
    `input` label for future variants. Malformed input is rejected with the
    error envelope; platform-reserved keys are stripped before use.
    """
    if not isinstance(args, dict):
        return None, "args must be a JSON object"
    fields = {k: v for k, v in args.items() if k not in RESERVED_KEYS}
    target = fields.get("input", "database")
    if not isinstance(target, str) or not target.strip():
        return None, "input must be a non-empty string"
    return target.strip(), None


# ---------------------------------------------------------------------------
# 5. ENTRY POINT
# ---------------------------------------------------------------------------

PAYMENT_METHODS = [
    ("cash", "Cash", "Physical currency tendered at the counter", 1, False),
    ("card", "Card", "Debit or credit card payment", 2, False),
    ("transfer", "Bank transfer", "Payment by bank transfer", 3, True),
    ("account", "Account", "Charge to the customer's account (requires a customer)", 4, False),
    ("gift_card", "Gift card", "Payment by gift card or store voucher", 5, False),
]


def _seed_payment_methods(cur):
    """Step 12: configurable payment methods for the point of sale.

    Marker-guarded and idempotent (ON CONFLICT on the code primary key).
    """
    for code, label, desc, sort, requires_ref in PAYMENT_METHODS:
        cur.execute(
            "INSERT INTO payment_methods (code, label, description, "
            "sort_order, requires_reference) "
            "VALUES (%s, %s, %s, %s, %s) ON CONFLICT (code) DO NOTHING",
            (code, label, desc, sort, requires_ref),
        )


SEED_BATCHES = [
    ("reference", _seed_reference, "units, roles, permissions, role grants, warehouses"),
    ("catalog-taxonomy", _seed_taxonomy, "11 categories, 12 brands"),
    ("catalog-image-tools", _seed_image_tools, "16 tools from products.png (sample data)"),
    ("catalog-branded", _seed_branded, "48 branded catalog products with barcodes"),
    ("catalog-step8", _seed_step8, "extra units, discount rules, alternative codes"),
    ("partners", _seed_partners, "6 customers, 5 suppliers, sample sales and purchase orders"),
    ("payment-methods", _seed_payment_methods, "configurable POS payment methods"),
]


def main(args, ctx=None):
    """Platform-compatible entry point (see docs/backend-conventions.md §3).

    The generated wrapper's entry point is `def main(args):`; it delegates
    here with the service context. `ctx.POSTGRESQL` is the per-invocation
    psycopg connection — never pooled, never reconnected, never hardcoded.
    """
    target, validation_error = _validated_args(args)
    if validation_error:
        _log("rejected request: {}".format(validation_error))
        return fail(validation_error)

    if not ctx or not hasattr(ctx, "POSTGRESQL") or ctx.POSTGRESQL is None:
        _log("PostgreSQL binding missing — action cannot run")
        return fail("PostgreSQL is not configured for this action")

    conn = ctx.POSTGRESQL
    data = {"target": target, "migrations": 0, "seeds": {}, "counts": {}}

    try:
        # -- stale-schema repair (drop tables left by an incompatible schema)
        dropped = _repair_stale_tables(conn)
        if dropped:
            data["repaired"] = dropped
            _log("dropped stale tables: {}".format(", ".join(dropped)))

        # -- migrations (idempotent DDL, one transaction) ------------------
        with conn.cursor() as cur:
            for stmt in DDL:
                cur.execute(stmt)
        conn.commit()
        data["migrations"] = len(DDL)
        _log("migrations applied: {}".format(len(DDL)))

        # -- seeds (marker-guarded, one transaction per batch) -------------
        with conn.cursor() as cur:
            for marker, fn, description in SEED_BATCHES:
                if _already_seeded(cur, marker):
                    data["seeds"][marker] = "skipped (already seeded)"
                    continue
                fn(cur)
                _mark_seeded(cur, marker, {"description": description})
                conn.commit()
                data["seeds"][marker] = "seeded"
                _log("seed batch committed: {}".format(marker))

        # -- read-back counts (verification) -------------------------------
        with conn.cursor() as cur:
            for table in ("units_of_measure", "product_categories", "brands",
                          "products", "product_variants", "product_images",
                          "barcodes", "product_alt_codes", "discount_rules",
                          "warehouses", "roles", "permissions",
                          "role_permissions", "inventory", "inventory_movements",
                          "customers", "suppliers", "sales", "sale_items",
                          "sale_payments", "payment_methods",
                          "purchase_orders", "goods_receipts", "seed_log"):
                cur.execute("SELECT count(*) FROM {}".format(table))
                data["counts"][table] = cur.fetchone()[0]
        conn.commit()
        _log("done: {}".format(data["counts"]))
        return ok(data)

    except Exception as exc:  # noqa: BLE001 — surface the real DB error
        try:
            conn.rollback()
        except Exception:
            pass
        _log("FAILED {} : {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))