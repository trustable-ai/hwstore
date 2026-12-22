-- ============================================================================
-- TrueERP — PostgreSQL schema (design reference, Phase 3)
-- ----------------------------------------------------------------------------
-- Target: PostgreSQL 14+ (Nuvolaris OpenServerless, psycopg via ctx.POSTGRESQL)
-- Scope:  small retail hardware store. Single store, single currency (EUR).
-- This file is the authoritative DDL. The runtime copy is created by the
-- private action `setup/database` (idempotent: IF NOT EXISTS everywhere),
-- executed via `ops ide setup` after the managed watcher deploys.
--
-- Conventions
--   * PKs:        BIGINT GENERATED ALWAYS AS IDENTITY
--   * Money:      NUMERIC (never FLOAT). Totals NUMERIC(12,2), unit prices
--                 NUMERIC(12,4) (hardware unit costs can need 4 decimals).
--   * Quantities: NUMERIC(12,3) (allows fractional units: 1.5 m hose, 0.25 kg)
--   * Instants:   TIMESTAMPTZ, stored UTC, rendered in store timezone.
--   * Business dates (document date, validity): DATE.
--   * Soft deletion: deleted_at TIMESTAMPTZ on master data only. Financial
--                 documents are never deleted (status transitions instead).
--   * Unique constraints on soft-deletable tables are PARTIAL indexes
--                 (WHERE deleted_at IS NULL) so names can be reused after
--                 a soft delete.
--   * Document numbers: PREFIX-YYYY-NNNNN, allocated transactionally from
--                 document_sequences (see docs/database-design.md).
--
-- Execution order
--   The SECURITY DOMAIN tables (roles, permissions, users) MUST be created
--   BEFORE the INVENTORY DOMAIN, because inventory_movements.user_id and
--   stock_adjustments.user_id carry foreign keys to users(id); PostgreSQL
--   rejects a forward reference to a table that does not exist yet. The
--   section numbers below keep the logical grouping, but the runtime action
--   `setup/database` emits the security tables before the inventory tables.
--   If you run this file top-to-bottom with psql, execute section 4 before
--   section 2 (or just run the setup/database action, which handles it).
-- ----------------------------------------------------------------------------
-- Step 8 extensions (already applied by the runtime setup/database action):
--   * units_of_measure.kind domain widened with 'area' (m2).
--   * product_variants gains min_price (price floor), is_package and
--     pack_qty (predefined packages sold as one unit).
--   * new tables product_alt_codes (manufacturer/supplier/internal codes
--     that scanner lookups resolve alongside barcodes) and discount_rules
--     (percent/fixed rules, optionally scoped to a category or brand).
--   * The runtime action also self-heals stale tables: each table carries a
--     signature column; on drift the stale table is dropped and recreated
--     by the migration loop (see _repair_stale_tables in the action module).
-- Step 12 extensions (already applied by the runtime setup/database action):
--   * sales gains idempotency_key (nullable) with a PARTIAL unique index
--     (WHERE idempotency_key IS NOT NULL) so retried/double-clicked checkouts
--     cannot create duplicate sales. NOTE: ON CONFLICT on a partial index
--     must repeat the WHERE predicate or PostgreSQL raises
--     InvalidColumnReference.
--   * new table payment_methods: the configurable payment-method registry
--     (code PK, label, sort order, requires_reference flag, is_active) that
--     the POS reads for its tender options. Seeded with cash, card,
--     transfer, account, gift_card.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- Helper trigger: keep updated_at current
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- Helper trigger: inventory_movements is an append-only ledger
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

-- ============================================================================
-- 1. CATALOG DOMAIN
-- ============================================================================

CREATE TABLE IF NOT EXISTS units_of_measure (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        TEXT        NOT NULL,                 -- 'pc', 'box', 'pair', 'm', 'kg', 'L', 'set', 'pack', 'm2', 'roll'
  name        TEXT        NOT NULL,
  kind        TEXT        NOT NULL CHECK (kind IN ('count','weight','volume','length','area')),
  decimals    SMALLINT    NOT NULL DEFAULT 0 CHECK (decimals BETWEEN 0 AND 3),
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_uom_code ON units_of_measure(code);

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
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_name  ON product_categories(name)  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_slug  ON product_categories(slug)  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS brands (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT        NOT NULL,
  country     TEXT,
  website     TEXT,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  deleted_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_brands_name ON brands(name) WHERE deleted_at IS NULL;

-- Product = sellable concept (name, category, brand, tax). Stock, price, SKU
-- and barcode live on product_variants (a hammer model with 600 g / 800 g
-- heads is ONE product, TWO variants).
CREATE TABLE IF NOT EXISTS products (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id BIGINT       NOT NULL REFERENCES product_categories(id) ON DELETE RESTRICT,
  brand_id    BIGINT       REFERENCES brands(id)                 ON DELETE SET NULL,
  name        TEXT         NOT NULL,
  description TEXT,
  tax_rate    NUMERIC(5,2) NOT NULL DEFAULT 22.00 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  is_sample_data BOOLEAN   NOT NULL DEFAULT FALSE,  -- true = seeded demo record (Step 2 image tools)
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,   -- catalog visibility
  deleted_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_brand    ON products(brand_id);
CREATE INDEX IF NOT EXISTS idx_products_name     ON products(lower(name));

CREATE TABLE IF NOT EXISTS product_variants (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id    BIGINT        NOT NULL REFERENCES products(id)          ON DELETE CASCADE,
  sku           TEXT          NOT NULL,                 -- globally unique, e.g. 'IMG-001'
  uom_id        BIGINT        NOT NULL REFERENCES units_of_measure(id)  ON DELETE RESTRICT,
  attributes    JSONB         NOT NULL DEFAULT '{}',    -- {"weight":"600g"}, {"size":"M8"}, {"pack":"50"}
  cost_price    NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  retail_price  NUMERIC(12,4) NOT NULL CHECK (retail_price >= 0),
  min_price     NUMERIC(12,4) CHECK (min_price IS NULL OR min_price >= 0), -- optional price floor; retail must be >= min
  is_package    BOOLEAN       NOT NULL DEFAULT FALSE,  -- sold as a predefined package
  pack_qty      INT           NOT NULL DEFAULT 1 CHECK (pack_qty >= 1),    -- units per package
  reorder_point NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  shelf_location TEXT,                              -- shelf/bin label shown in the UI
  is_active     BOOLEAN       NOT NULL DEFAULT TRUE,
  deleted_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_variants_sku ON product_variants(sku) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_variants_product   ON product_variants(product_id);

CREATE TABLE IF NOT EXISTS product_images (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  BIGINT       NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url         TEXT         NOT NULL,   -- app-served path, e.g. '/products/0101-claw-hammer.png'
  alt_text    TEXT,
  sort_order  INT          NOT NULL DEFAULT 0,
  is_primary  BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id);
-- "at most one primary image per product" is enforced by the action layer
-- (single-statement update inside the image-save transaction).

CREATE TABLE IF NOT EXISTS barcodes (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  variant_id  BIGINT      NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  code        TEXT        NOT NULL,
  symbology   TEXT        NOT NULL CHECK (symbology IN ('EAN13','EAN8','CODE128','QR','INTERNAL')),
  is_primary  BOOLEAN     NOT NULL DEFAULT FALSE,
  label       TEXT,
  status      TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active','printed','disabled')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_barcodes_code    ON barcodes(code);          -- global: one code -> one variant
CREATE INDEX IF NOT EXISTS idx_barcodes_variant       ON barcodes(variant_id);

-- Alternative product codes (manufacturer / supplier / internal). Scanner
-- lookups (v1/barcodes?code=) resolve these alongside barcodes; the code is
-- globally unique so one code always maps to exactly one variant.
CREATE TABLE IF NOT EXISTS product_alt_codes (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  variant_id  BIGINT      NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  code        TEXT        NOT NULL,
  kind        TEXT        NOT NULL DEFAULT 'internal' CHECK (kind IN ('manufacturer','supplier','internal')),
  label       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alt_codes_code    ON product_alt_codes(code);
CREATE INDEX IF NOT EXISTS idx_alt_codes_variant       ON product_alt_codes(variant_id);

-- Discount rules. kind 'percent' => amount is a percentage (<= 100);
-- 'fixed' => amount is an absolute EUR deduction. category_id / brand_id
-- scope the rule (NULL = global); min_qty gates the rule on line quantity.
CREATE TABLE IF NOT EXISTS discount_rules (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT        NOT NULL,
  description TEXT,
  kind        TEXT        NOT NULL CHECK (kind IN ('percent','fixed')),
  amount      NUMERIC(12,4) NOT NULL CHECK (amount >= 0),
  min_qty     NUMERIC(12,3) NOT NULL DEFAULT 1 CHECK (min_qty >= 0),
  category_id BIGINT      REFERENCES product_categories(id) ON DELETE CASCADE,
  brand_id    BIGINT      REFERENCES brands(id)              ON DELETE SET NULL,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_discount_rules_name     ON discount_rules(name);
CREATE INDEX IF NOT EXISTS idx_discount_rules_category       ON discount_rules(category_id);

-- ============================================================================
-- 2. INVENTORY DOMAIN
-- ============================================================================

CREATE TABLE IF NOT EXISTS warehouses (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        TEXT        NOT NULL,                 -- 'STORE', 'YARD'
  name        TEXT        NOT NULL,
  is_default  BOOLEAN     NOT NULL DEFAULT FALSE,
  address     TEXT,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_warehouses_code ON warehouses(code);

-- Current stock state (cache). The immutable ledger is inventory_movements.
-- Every stock change updates BOTH in one transaction.
CREATE TABLE IF NOT EXISTS inventory (
  warehouse_id  BIGINT        NOT NULL REFERENCES warehouses(id)        ON DELETE RESTRICT,
  variant_id    BIGINT        NOT NULL REFERENCES product_variants(id)  ON DELETE CASCADE,
  qty_on_hand   NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
  qty_reserved  NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty_reserved >= 0),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  PRIMARY KEY (warehouse_id, variant_id)
);
-- available = qty_on_hand - qty_reserved (computed; never stored)

CREATE TABLE IF NOT EXISTS inventory_movements (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  warehouse_id    BIGINT        NOT NULL REFERENCES warehouses(id)       ON DELETE RESTRICT,
  variant_id      BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  movement_type   TEXT          NOT NULL CHECK (movement_type IN
                    ('purchase','sale','sale_return','adjustment','transfer','damage','count')),
  qty             NUMERIC(12,3) NOT NULL CHECK (qty <> 0),   -- signed: + in, - out
  doc_type        TEXT          CHECK (doc_type IN ('sale','return','quote','po','receipt','adjustment','transfer')),
  doc_id          BIGINT,                                    -- polymorphic; app-enforced integrity
  document_number TEXT,                                      -- human-readable reference snapshot
  unit_cost       NUMERIC(12,4),                             -- cost snapshot on purchases
  user_id         BIGINT        REFERENCES users(id)         ON DELETE SET NULL,
  note            TEXT,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_movements_variant_time ON inventory_movements(variant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_movements_warehouse    ON inventory_movements(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_movements_doc          ON inventory_movements(doc_type, doc_id);
CREATE TRIGGER trg_movements_immutable
  BEFORE UPDATE OR DELETE ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION block_mutation();

-- Flat by design: ONE variant per adjustment row (no items table needed).
-- Posting = INSERT row + UPDATE inventory + INSERT movement, one transaction.
CREATE TABLE IF NOT EXISTS stock_adjustments (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number        TEXT          NOT NULL,                 -- ADJ-2025-00001
  warehouse_id  BIGINT        NOT NULL REFERENCES warehouses(id)       ON DELETE RESTRICT,
  variant_id    BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  qty_change    NUMERIC(12,3) NOT NULL CHECK (qty_change <> 0),
  reason        TEXT          NOT NULL CHECK (reason IN ('damage','theft','count_correction','sample','other')),
  status        TEXT          NOT NULL DEFAULT 'posted' CHECK (status IN ('draft','posted','cancelled')),
  user_id       BIGINT        REFERENCES users(id)      ON DELETE SET NULL,
  note          TEXT,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  posted_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_adjustments_number ON stock_adjustments(number);
CREATE INDEX IF NOT EXISTS idx_adjustments_variant      ON stock_adjustments(variant_id);

-- ============================================================================
-- 3. PARTNER DOMAIN (customers, suppliers, contacts, addresses)
-- ============================================================================

CREATE TABLE IF NOT EXISTS customers (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code              TEXT          NOT NULL,             -- 'C-0001'
  customer_type     TEXT          NOT NULL DEFAULT 'retail'
                    CHECK (customer_type IN ('retail','trade','contractor')),
  name              TEXT          NOT NULL,
  vat_number        TEXT,
  email             TEXT,
  phone             TEXT,
  credit_limit      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  balance           NUMERIC(12,2) NOT NULL DEFAULT 0,   -- open account; > 0 = customer owes
  tax_rate_default  NUMERIC(5,2)  NOT NULL DEFAULT 22.00,
  notes             TEXT,
  is_active         BOOLEAN       NOT NULL DEFAULT TRUE,
  deleted_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_code   ON customers(code) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_customers_name         ON customers(lower(name));

CREATE TABLE IF NOT EXISTS suppliers (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code            TEXT          NOT NULL,               -- 'S-0001'
  name            TEXT          NOT NULL,
  vat_number      TEXT,
  email           TEXT,
  phone           TEXT,
  payment_terms   TEXT,                                 -- '30 days', 'immediate'
  lead_time_days  INT           CHECK (lead_time_days IS NULL OR lead_time_days >= 0),
  notes           TEXT,
  is_active       BOOLEAN       NOT NULL DEFAULT TRUE,
  deleted_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_code ON suppliers(code) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_suppliers_name       ON suppliers(lower(name));

-- contacts / addresses are shared by customers AND suppliers:
-- exactly one of the two FK columns is set (CHECK below). Real FKs are kept
-- on both sides; the "exactly one" rule is a CHECK + app logic.
CREATE TABLE IF NOT EXISTS contacts (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id) ON DELETE CASCADE,
  supplier_id BIGINT REFERENCES suppliers(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  role        TEXT,                          -- 'owner', 'purchasing', 'technical', ...
  email       TEXT,
  phone       TEXT,
  is_primary  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((customer_id IS NULL) <> (supplier_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_contacts_customer ON contacts(customer_id);
CREATE INDEX IF NOT EXISTS idx_contacts_supplier ON contacts(supplier_id);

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
);
CREATE INDEX IF NOT EXISTS idx_addresses_customer ON addresses(customer_id);
CREATE INDEX IF NOT EXISTS idx_addresses_supplier ON addresses(supplier_id);

-- ============================================================================
-- 4. SECURITY DOMAIN (users, roles, permissions)
-- ============================================================================

CREATE TABLE IF NOT EXISTS roles (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key         TEXT NOT NULL,                 -- 'admin','manager','cashier','stock-keeper'
  name        TEXT NOT NULL,
  description TEXT,
  is_system   BOOLEAN NOT NULL DEFAULT FALSE  -- system roles cannot be deleted
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_key ON roles(key);

CREATE TABLE IF NOT EXISTS permissions (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key         TEXT NOT NULL,                 -- 'sales.create','sales.refund','catalog.edit','stock.adjust',...
  description TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_permissions_key ON permissions(key);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id       BIGINT NOT NULL REFERENCES roles(id)       ON DELETE CASCADE,
  permission_id BIGINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- One role per user (deliberately simpler than user<->role M:N for a small
-- store; a user can be granted extra permissions via role edits).
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role_id       BIGINT      NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  email         TEXT        NOT NULL,
  full_name     TEXT        NOT NULL,
  password_hash TEXT,                         -- only if local auth is ever needed;
                                              -- Trustant sessions are Redis-backed opaque tokens
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON users(lower(email));

CREATE TABLE IF NOT EXISTS audit_logs (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action          TEXT NOT NULL,               -- 'create','update','delete','login','refund','void',...
  entity_type     TEXT NOT NULL,               -- 'sale','product','customer',...
  entity_id       BIGINT,
  document_number TEXT,
  old_values      JSONB,
  new_values      JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_time   ON audit_logs(created_at);

-- ============================================================================
-- 5. DOCUMENT NUMBERING (support table — see design doc §7)
-- ============================================================================

CREATE TABLE IF NOT EXISTS document_sequences (
  doc_type    TEXT NOT NULL CHECK (doc_type IN
                ('sale','return','quote','po','receipt','adjustment','expense')),
  seq_year    INT  NOT NULL,
  last_number BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (doc_type, seq_year)
);
-- Allocation (inside the document's transaction, gapless-per-commit):
--   UPDATE document_sequences
--      SET last_number = last_number + 1
--    WHERE doc_type = $1 AND seq_year = $2
--   RETURNING last_number;

-- Seed-marker table: demo seeds run exactly once and are never duplicated on
-- re-deploy (see the private action `setup/database`).
CREATE TABLE IF NOT EXISTS seed_log (
  marker      TEXT PRIMARY KEY,
  seeded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  details     JSONB
);

-- ============================================================================
-- 6. SALES DOMAIN (sales, quotes, returns)
-- ============================================================================

CREATE TABLE IF NOT EXISTS quotes (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number        TEXT          NOT NULL,               -- QT-2025-00004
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
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_quotes_number ON quotes(number);
CREATE INDEX IF NOT EXISTS idx_quotes_customer     ON quotes(customer_id);
CREATE INDEX IF NOT EXISTS idx_quotes_status       ON quotes(status);

CREATE TABLE IF NOT EXISTS quote_items (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id    BIGINT        NOT NULL REFERENCES quotes(id)            ON DELETE CASCADE,
  variant_id  BIGINT        NOT NULL REFERENCES product_variants(id)  ON DELETE RESTRICT,
  product_name TEXT         NOT NULL,                 -- snapshot
  sku         TEXT          NOT NULL,                 -- snapshot
  qty         NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  unit_price  NUMERIC(12,4) NOT NULL CHECK (unit_price >= 0),  -- snapshot, excl. VAT
  discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  tax_rate    NUMERIC(5,2)  NOT NULL DEFAULT 22.00,   -- snapshot
  line_subtotal NUMERIC(12,2) NOT NULL,
  line_tax      NUMERIC(12,2) NOT NULL,
  line_total    NUMERIC(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote   ON quote_items(quote_id);
CREATE INDEX IF NOT EXISTS idx_quote_items_variant ON quote_items(variant_id);

CREATE TABLE IF NOT EXISTS sales (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number         TEXT          NOT NULL,               -- SO-2025-00042
  sold_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  customer_id    BIGINT        REFERENCES customers(id) ON DELETE SET NULL,  -- NULL = walk-in
  warehouse_id   BIGINT        NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  cashier_id     BIGINT        REFERENCES users(id) ON DELETE SET NULL,
  quote_id       BIGINT        REFERENCES quotes(id) ON DELETE SET NULL,     -- set when converted
  status         TEXT          NOT NULL DEFAULT 'held'
                 CHECK (status IN ('held','completed','refunded','cancelled')),
  subtotal       NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_total      NUMERIC(12,2) NOT NULL DEFAULT 0,
  total          NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  note           TEXT,
  -- Step 12: client-supplied idempotency key; a retried checkout with the
  -- same key returns the original sale instead of charging stock twice.
  idempotency_key TEXT,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_number ON sales(number);
CREATE INDEX IF NOT EXISTS idx_sales_sold_at      ON sales(sold_at);
CREATE INDEX IF NOT EXISTS idx_sales_customer     ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_status       ON sales(status);
-- Partial unique index: only non-NULL keys are unique (historical rows
-- without a key are unaffected). ON CONFLICT must repeat the predicate:
--   ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_idempotency_key
  ON sales(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS sale_items (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id       BIGINT        NOT NULL REFERENCES sales(id)            ON DELETE CASCADE,
  variant_id    BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  product_name  TEXT          NOT NULL,                 -- snapshot at sale time
  sku           TEXT          NOT NULL,                 -- snapshot
  qty           NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  unit_price    NUMERIC(12,4) NOT NULL CHECK (unit_price >= 0),  -- snapshot, excl. VAT
  discount_pct  NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  tax_rate      NUMERIC(5,2)  NOT NULL DEFAULT 22.00,   -- snapshot
  line_subtotal NUMERIC(12,2) NOT NULL,                 -- qty * unit_price * (1 - disc/100)
  line_tax      NUMERIC(12,2) NOT NULL,
  line_total    NUMERIC(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale    ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_variant ON sale_items(variant_id);

-- Step 12: configurable payment-method registry. The POS reads this table
-- for its tender options; `code` is the PK because it must match
-- sale_payments.method exactly. New *codes* beyond the seeded set require a
-- schema migration (the sale_payments CHECK constraint is the DB-level
-- backstop); disabling (is_active = false) is preferred over deletion so
-- payment history stays intact.
CREATE TABLE IF NOT EXISTS payment_methods (
  code               TEXT        PRIMARY KEY,
  label              TEXT        NOT NULL,
  description        TEXT,
  is_active          BOOLEAN     NOT NULL DEFAULT TRUE,
  sort_order         INT         NOT NULL DEFAULT 0,
  requires_reference BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Split payments / tendered cash are first-class rows (one sale, N tenders).
CREATE TABLE IF NOT EXISTS sale_payments (
  id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id   BIGINT        NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  method    TEXT          NOT NULL CHECK (method IN ('cash','card','transfer','account','gift_card')),
  amount    NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  tendered  NUMERIC(12,2),                -- cash tendered (for change calculation)
  reference TEXT,                         -- card auth code / transfer reference
  paid_at   TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments(sale_id);
-- Rule (app-enforced in the checkout transaction):
--   SUM(sale_payments.amount) = sales.total

CREATE TABLE IF NOT EXISTS sale_returns (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number        TEXT          NOT NULL,               -- RT-2025-00007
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
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_returns_number ON sale_returns(number);
CREATE INDEX IF NOT EXISTS idx_returns_sale         ON sale_returns(sale_id);
CREATE INDEX IF NOT EXISTS idx_returns_status       ON sale_returns(status);

CREATE TABLE IF NOT EXISTS return_items (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  return_id    BIGINT        NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
  sale_item_id BIGINT        NOT NULL REFERENCES sale_items(id)   ON DELETE RESTRICT,
  variant_id   BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  qty          NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  unit_price   NUMERIC(12,4) NOT NULL,                -- snapshot from the original sale
  restock      BOOLEAN       NOT NULL DEFAULT TRUE,   -- false = damaged, no stock back
  line_total   NUMERIC(12,2) NOT NULL,
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_return_items_return ON return_items(return_id);
-- Rule (app-enforced): SUM(return_items.qty) per sale_item <= original qty.

-- ============================================================================
-- 7. PURCHASING DOMAIN (purchase orders, goods receipts)
-- ============================================================================

CREATE TABLE IF NOT EXISTS purchase_orders (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number        TEXT          NOT NULL,               -- PO-2025-00013
  supplier_id   BIGINT        NOT NULL REFERENCES suppliers(id)   ON DELETE RESTRICT,
  warehouse_id  BIGINT        NOT NULL REFERENCES warehouses(id)  ON DELETE RESTRICT,
  status        TEXT          NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft','ordered','partial','received','cancelled')),
  ordered_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  expected_date DATE,
  subtotal      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  tax_total     NUMERIC(12,2) NOT NULL DEFAULT 0,
  total         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  created_by    BIGINT        REFERENCES users(id) ON DELETE SET NULL,
  note          TEXT,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_number      ON purchase_orders(number);
CREATE INDEX IF NOT EXISTS idx_pos_supplier          ON purchase_orders(supplier_id);
CREATE INDEX IF NOT EXISTS idx_pos_status            ON purchase_orders(status);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_id        BIGINT        NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  variant_id   BIGINT        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  product_name TEXT          NOT NULL,                 -- snapshot
  sku          TEXT          NOT NULL,                 -- snapshot
  qty_ordered  NUMERIC(12,3) NOT NULL CHECK (qty_ordered > 0),
  qty_received NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  unit_cost    NUMERIC(12,4) NOT NULL CHECK (unit_cost >= 0),
  line_total   NUMERIC(12,2) NOT NULL,
  CHECK (qty_received <= qty_ordered)                 -- no over-receipt (small retail)
);
CREATE INDEX IF NOT EXISTS idx_po_items_po      ON purchase_order_items(po_id);
CREATE INDEX IF NOT EXISTS idx_po_items_variant ON purchase_order_items(variant_id);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number            TEXT        NOT NULL,             -- GR-2025-00009
  purchase_order_id BIGINT      REFERENCES purchase_orders(id) ON DELETE SET NULL,
                                                       -- NULL = direct receipt (no PO)
  supplier_id       BIGINT      REFERENCES suppliers(id) ON DELETE SET NULL,  -- denormalized for direct receipts
  warehouse_id      BIGINT      NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  status            TEXT        NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','completed','cancelled')),
  received_at       TIMESTAMPTZ,
  received_by       BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  note              TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_number ON goods_receipts(number);
CREATE INDEX IF NOT EXISTS idx_receipts_po           ON goods_receipts(purchase_order_id);

CREATE TABLE IF NOT EXISTS goods_receipt_items (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_id   BIGINT        NOT NULL REFERENCES goods_receipts(id)    ON DELETE CASCADE,
  po_item_id   BIGINT        REFERENCES purchase_order_items(id)       ON DELETE SET NULL,
  variant_id   BIGINT        NOT NULL REFERENCES product_variants(id)  ON DELETE RESTRICT,
  product_name TEXT          NOT NULL,                 -- snapshot
  qty          NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  unit_cost    NUMERIC(12,4) NOT NULL CHECK (unit_cost >= 0),
  line_total   NUMERIC(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt  ON goods_receipt_items(receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_items_po_item  ON goods_receipt_items(po_item_id);

-- ============================================================================
-- 8. FINANCE DOMAIN
-- ============================================================================

CREATE TABLE IF NOT EXISTS expenses (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number         TEXT        NOT NULL,               -- EX-2025-00021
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
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_expenses_number ON expenses(number);
CREATE INDEX IF NOT EXISTS idx_expenses_date         ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_category     ON expenses(category);

-- ============================================================================
-- updated_at triggers
-- ============================================================================
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'product_categories','brands','products','product_variants',
    'customers','suppliers','users','quotes','sales',
    'purchase_orders'
  ] LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%1$s_updated ON %1$s;
       CREATE TRIGGER trg_%1$s_updated BEFORE UPDATE ON %1$s
       FOR EACH ROW EXECUTE FUNCTION set_updated_at();', t);
  END LOOP;
END;
$$;

COMMIT;

-- ----------------------------------------------------------------------------
-- Seed data (units_of_measure, roles, permissions, role_permissions, default
-- warehouse, categories, brands) lives in the private action `setup/database`
-- as idempotent INSERT ... ON CONFLICT DO NOTHING statements — not in this DDL.
-- ----------------------------------------------------------------------------
