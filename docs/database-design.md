# TrueERP — Database Design

Phase 3 deliverable. Companion files: [`schema.sql`](./schema.sql) (authoritative
DDL) and [`architecture.md`](./architecture.md) (backend architecture).

Target: **PostgreSQL** on Nuvolaris OpenServerless, accessed exclusively through
Python actions via `ctx.POSTGRESQL` (psycopg). Redis and Milvus remain optional
and are **not** part of this schema.

---

## 1. Conventions

| Concern | Decision |
|---|---|
| Primary keys | `BIGINT GENERATED ALWAYS AS IDENTITY` — simple, ordered, sufficient for a single-store retail DB (no UUID collision concerns; one database, one writer cluster) |
| Money | `NUMERIC(12,2)` for totals/amounts, `NUMERIC(12,4)` for unit prices/costs. **Never FLOAT** — exact decimal arithmetic |
| Quantities | `NUMERIC(12,3)` — hardware is sold by piece but also by length/weight (1.5 m hose, 0.25 kg screws) |
| Instants | `TIMESTAMPTZ`, stored UTC, rendered in store timezone (Europe/Rome) |
| Business dates | `DATE` (document date, quote validity, expense date) |
| Soft deletion | `deleted_at TIMESTAMPTZ` on **master data only** (products, variants, categories, brands, customers, suppliers, users). Financial documents are **never deleted** — status transitions + reversal movements instead |
| Unique constraints on soft-deletable tables | **Partial** indexes (`WHERE deleted_at IS NULL`) so a name can be reused after soft delete |
| Document numbers | `PREFIX-YYYY-NNNNN` (SO, QT, RT, PO, GR, ADJ, EX), allocated transactionally from `document_sequences` (§7) |
| Naming | snake_case tables (plural) and columns; indexes `idx_*`, unique `uq_*`, PK `pkey` |
| Currency | Single currency EUR. No multi-currency tables (deliberate exclusion) |

---

## 2. ER Diagram

```mermaid
erDiagram
    %% ---------- Catalog ----------
    product_categories  ||--o{ products          : "classifies"
    brands              |o--o{ products          : "brands (optional)"
    products            ||--|{ product_variants  : "sells as variants"
    products            ||--o{ product_images    : "has photos"
    product_variants    ||--o{ barcodes          : "scanned via"
    units_of_measure    ||--o{ product_variants  : "measured in"

    %% ---------- Inventory ----------
    warehouses          ||--o{ inventory          : "holds stock in"
    product_variants    ||--o{ inventory          : "stocked as"
    product_variants    ||--o{ inventory_movements : "ledger of"
    warehouses          ||--o{ inventory_movements : "located at"
    product_variants    ||--o{ stock_adjustments  : "corrected by"
    warehouses          ||--o{ stock_adjustments  : "adjusted in"

    %% ---------- Partners ----------
    customers           ||--o{ contacts           : "has"
    suppliers           ||--o{ contacts           : "has"
    customers           ||--o{ addresses          : "has"
    suppliers           ||--o{ addresses          : "has"

    %% ---------- Security ----------
    roles               ||--o{ users              : "assigns"
    roles               ||--o{ role_permissions   : "grants"
    permissions         ||--o{ role_permissions   : "granted via"
    users               |o--o{ audit_logs         : "produces"

    %% ---------- Sales ----------
    customers           |o--o{ sales              : "makes (NULL = walk-in)"
    warehouses          ||--o{ sales              : "fulfils from"
    users               |o--o{ sales              : "cashes"
    quotes              |o--o{ sales              : "converted from"
    sales               ||--|{ sale_items         : "contains"
    product_variants    ||--o{ sale_items         : "sold as"
    sales               ||--o{ sale_payments      : "paid by"
    sales               ||--o{ sale_returns       : "returned via"
    sale_returns        ||--|{ return_items       : "contains"
    sale_items          ||--o{ return_items       : "returns reference"
    product_variants    ||--o{ return_items       : "returned as"
    customers           |o--o{ quotes             : "requests"
    quotes              ||--|{ quote_items        : "contains"
    product_variants    ||--o{ quote_items        : "quoted as"

    %% ---------- Purchasing ----------
    suppliers           ||--o{ purchase_orders    : "supplies"
    warehouses          ||--o{ purchase_orders    : "delivers to"
    purchase_orders     ||--|{ purchase_order_items : "contains"
    product_variants    ||--o{ purchase_order_items : "ordered as"
    purchase_orders     |o--o{ goods_receipts     : "received against"
    goods_receipts      ||--o{ goods_receipt_items : "contains"
    purchase_order_items |o--o{ goods_receipt_items : "fulfils"
    product_variants    ||--o{ goods_receipt_items : "received as"
    warehouses          ||--o{ goods_receipts     : "receives into"

    %% ---------- Finance ----------
    users               |o--o{ expenses           : "records"
```

### Domain map (ASCII overview)

```
┌─ CATALOG ─────────────────────────────┐   ┌─ PARTNERS ──────────────────┐
│ product_categories ─┐                 │   │ customers ──┬─ contacts     │
│ brands ─────────────┼─> products      │   │              └─ addresses   │
│                     │   └─ product_variants <─ barcodes, units_of_measure│
│                     │        └─ product_images          │               │
└─────────────────────┼─────────────────┘   │ suppliers ──┬─ contacts      │
                      │                     │              └─ addresses    │
┌─ INVENTORY ─────────┼─────────────────┐   └──────────────┼──────────────┘
│ warehouses ── inventory (variant × wh)│                  │
│ inventory_movements (append-only)     │   ┌─ SECURITY ───┼──────────────┐
│ stock_adjustments                     │   │ roles ─ users ─ audit_logs  │
└──────────────────────┬────────────────┘   │   └ role_permissions ─ permissions
                       │                    └─────────────────────────────┘
┌─ SALES ──────────────┼─────────────────┐
│ quotes ─ quote_items │                 │
│ sales ─┬─ sale_items ── sale_payments  │
│        └─ sale_returns ─ return_items  │
└──────────────────────┬─────────────────┘
┌─ PURCHASING ─────────┼─────────────────┐   ┌─ FINANCE ──────────────────┐
│ purchase_orders ─ purchase_order_items │   │ expenses                   │
│ goods_receipts ─ goods_receipt_items   │   └────────────────────────────┘
└────────────────────────────────────────┘
```

---

## 3. Entity Definitions

Full DDL with every column, constraint and index is in [`schema.sql`](./schema.sql).
Summary per entity (PK underlined conceptually; FKs listed):

### 3.1 Catalog

| Table | Purpose | Key columns | Constraints / indexes |
|---|---|---|---|
| `units_of_measure` | Sellable units (pc, box, pair, m, kg, L, set) | `code`, `kind` (count/weight/volume/length), `decimals` | `uq_uom_code` |
| `product_categories` | Shelf taxonomy | `name`, `slug`, `sort_order`, soft delete | partial-unique name & slug |
| `brands` | Manufacturer reference (optional per product) | `name`, `country`, soft delete | partial-unique name |
| `products` | Sellable **concept**: name, category, brand, tax | FK `category_id` (RESTRICT), `brand_id` (SET NULL); `tax_rate` default 22 | `idx_products_category`, `idx_products_brand`, `idx_products_name` (lower) |
| `product_variants` | The **stock-keeping unit**: SKU, price, stock config | FK `product_id` (CASCADE), `uom_id` (RESTRICT); `attributes JSONB`; `cost_price`, `retail_price`, `reorder_point` | `uq_variants_sku` (global, partial); `idx_variants_product` |
| `product_images` | Photo references per product | FK `product_id` (CASCADE); `url`, `alt_text`, `sort_order`, `is_primary` | `idx_product_images_product`; one-primary rule enforced in action layer |
| `barcodes` | Scannable codes, one per variant (multiple allowed) | FK `variant_id` (CASCADE); `code`, `symbology`, `is_primary`, `status` | `uq_barcodes_code` **global** (one code → one variant); `idx_barcodes_variant` |

**Product vs variant.** A product is the catalog concept ("Claw hammer 16 oz");
variants are the concrete sellable/stockable items (600 g head vs 800 g head).
Stock, price, SKU and barcode live on the variant. A single-variant product is
the normal case in hardware retail — the split exists so multi-size items
(screws M6/M8, paint 0.75 L/2.5 L) don't duplicate catalog data.

### 3.2 Inventory

| Table | Purpose | Key columns | Constraints / indexes |
|---|---|---|---|
| `warehouses` | Storage locations (STORE, YARD) | `code` unique, `is_default` | `uq_warehouses_code` |
| `inventory` | **Current state** cache: qty per (warehouse, variant) | PK `(warehouse_id, variant_id)`; `qty_on_hand`, `qty_reserved` (both ≥ 0) | available = on_hand − reserved (computed, never stored) |
| `inventory_movements` | **Immutable ledger** of every stock change | FKs warehouse/variant (RESTRICT); signed `qty`; `movement_type`; polymorphic `doc_type`+`doc_id`+`document_number`; `unit_cost` snapshot | `idx_movements_variant_time`, `idx_movements_warehouse`, `idx_movements_doc`; **append-only trigger** blocks UPDATE/DELETE |
| `stock_adjustments` | Flat correction record (damage, theft, count) | FKs warehouse/variant; `qty_change` signed; `reason`; `number` ADJ-YYYY-NNNNN | `uq_adjustments_number`; one variant per row (no items table — deliberate) |

**Stock tracking model** (perpetual inventory):
1. `inventory_movements` is the source of truth (append-only, DB-trigger protected).
2. `inventory.qty_on_hand` is the current-state cache, updated in the **same
   transaction** as the movement insert.
3. Availability check on sale: `SELECT ... FOR UPDATE` on the inventory row,
   verify `qty_on_hand - qty_reserved >= qty`, then decrement.
4. Physical counts are posted as `stock_adjustments` (reason `count_correction`),
   which produce a movement of type `count`.

### 3.3 Partners

| Table | Purpose | Key columns | Constraints / indexes |
|---|---|---|---|
| `customers` | Retail/trade/contractor buyers | `code` unique; `customer_type`; `credit_limit`, `balance` (account sales); `tax_rate_default`; soft delete | `uq_customers_code` (partial); `idx_customers_name` |
| `suppliers` | Vendors | `code` unique; `payment_terms`, `lead_time_days`; soft delete | `uq_suppliers_code` (partial); `idx_suppliers_name` |
| `contacts` | People at a customer **or** supplier | FK `customer_id` **or** `supplier_id` (exactly one, CHECK); `name`, `role`, email/phone, `is_primary` | CHECK `(customer_id IS NULL) <> (supplier_id IS NULL)`; indexes on both FKs |
| `addresses` | Billing/shipping/physical/legal addresses | same exactly-one-party pattern; `address_type`; line1/city/postal/country; `is_primary` | same CHECK; indexes on both FKs |

The shared `contacts`/`addresses` pattern keeps real FK constraints on both
sides while honoring the single-table requirement; the "exactly one party"
rule is a CHECK constraint plus action-layer logic.

### 3.4 Security

| Table | Purpose | Key columns | Constraints / indexes |
|---|---|---|---|
| `roles` | admin / manager / cashier / stock-keeper | `key` unique; `is_system` (system roles undeletable) | `uq_roles_key` |
| `permissions` | Granular keys (`sales.create`, `sales.refund`, `catalog.edit`, `stock.adjust`, …) | `key` unique | `uq_permissions_key` |
| `role_permissions` | M:N grant table (junction — required, not optional) | PK `(role_id, permission_id)` | cascade both sides |
| `users` | Staff accounts; **one role per user** | FK `role_id` (RESTRICT); `email`, `full_name`, optional `password_hash`, `last_login_at` | `uq_users_email` (lower); `idx` implicit on role_id |
| `audit_logs` | Who changed what, when | FK `user_id` (SET NULL); `action`, `entity_type`, `entity_id`, `document_number`, `old_values`/`new_values` JSONB | `idx_audit_entity`, `idx_audit_time` |

One role per user is deliberately simpler than a user↔role M:N for a small
store; extra grants are handled by editing the role's permission set.

### 3.5 Sales domain

| Table | Purpose | Key columns | Constraints / indexes |
|---|---|---|---|
| `quotes` | Pre-sales estimates | `number` QT-YYYY-NNNNN; FK customer (SET NULL), warehouse; `status` draft/sent/accepted/rejected/expired; `valid_until DATE`; totals | `uq_quotes_number`; `idx_quotes_customer`, `idx_quotes_status` |
| `quote_items` | Quote lines (price/tax snapshots) | FK quote (CASCADE), variant (RESTRICT); `qty`, `unit_price`, `discount_pct`, `tax_rate`, line totals | `idx_quote_items_quote`, `idx_quote_items_variant` |
| `sales` | Completed/held/refunded sales | `number` SO-YYYY-NNNNN; FK customer (SET NULL, NULL = walk-in), warehouse (RESTRICT), cashier (SET NULL), `quote_id` (SET NULL, conversion link); `status` held/completed/refunded/cancelled; `subtotal`, `discount_total`, `tax_total`, `total` | `uq_sales_number`; `idx_sales_sold_at`, `idx_sales_customer`, `idx_sales_status` |
| `sale_items` | Sale lines — **immutable snapshots** | FK sale (CASCADE), variant (RESTRICT); `product_name`, `sku` snapshots; `qty`, `unit_price`, `discount_pct`, `tax_rate`; line subtotals | `idx_sale_items_sale`, `idx_sale_items_variant` |
| `sale_payments` | Tenders (split payments supported) | FK sale (CASCADE); `method` cash/card/transfer/account/gift_card; `amount`, `tendered` (change), `reference` | `idx_sale_payments_sale`; rule: Σ amount = sale.total (app-enforced in checkout txn) |
| `sale_returns` | Return headers | `number` RT-YYYY-NNNNN; FK sale (RESTRICT), customer; `status` pending/approved/completed/rejected; `refund_method`; `total`; requester/approver | `uq_returns_number`; `idx_returns_sale`, `idx_returns_status` |
| `return_items` | Return lines | FK return (CASCADE), `sale_item_id` (RESTRICT), variant (RESTRICT); `qty`, `unit_price` snapshot; `restock` flag (false = damaged) | `idx_return_items_return`; rule: Σ qty per sale_item ≤ original |

**Price management.** Prices are **snapshotted** onto every document line
(`unit_price`, `discount_pct`, `tax_rate`, name, sku). Changing a variant's
price never alters past sales/quotes/POs. Cost changes likewise only affect
future purchases. This is the standard retail approach and removes any need
for price-history tables.

### 3.6 Purchasing domain

| Table | Purpose | Key columns | Constraints / indexes |
|---|---|---|---|
| `purchase_orders` | Orders to suppliers | `number` PO-YYYY-NNNNN; FK supplier (RESTRICT), warehouse; `status` draft/ordered/partial/received/cancelled; `expected_date`; totals | `uq_pos_number`; `idx_pos_supplier`, `idx_pos_status` |
| `purchase_order_items` | Ordered lines | FK po (CASCADE), variant (RESTRICT); `qty_ordered`, `qty_received` (≥ 0, ≤ ordered), `unit_cost`, snapshot name/sku | `idx_po_items_po`, `idx_po_items_variant` |
| `goods_receipts` | Deliveries into stock | `number` GR-YYYY-NNNNN; FK po (**nullable** — direct receipts allowed), supplier (denormalized), warehouse; `status` draft/completed/cancelled; `received_at`, `received_by` | `uq_receipts_number`; `idx_receipts_po` |
| `goods_receipt_items` | Received lines | FK receipt (CASCADE), `po_item_id` (nullable, SET NULL), variant (RESTRICT); `qty`, `unit_cost` | `idx_receipt_items_receipt`, `idx_receipt_items_po_item` |

### 3.7 Finance & support

| Table | Purpose | Key columns | Constraints / indexes |
|---|---|---|---|
| `expenses` | Operating expenses | `number` EX-YYYY-NNNNN; `category` (rent/utilities/salaries/…); `amount`, `expense_date DATE`, `vendor`, `payment_method`, `receipt_url`, FK user | `uq_expenses_number`; `idx_expenses_date`, `idx_expenses_category` |
| `document_sequences` | **Support table** for transactional numbering | PK `(doc_type, seq_year)`; `last_number` | see §7 |

---

## 4. Relationship Explanations

**Catalog chain.** `product_categories 1─N products`, `brands 0..1─N products`
(a product may be unbranded — the 16 image-catalog products have no brand),
`products 1─N product_variants` (≥ 1: a product always has at least one
sellable variant), `products 1─N product_images`, `product_variants 1─N
barcodes`, `units_of_measure 1─N product_variants`.

**Inventory.** `inventory` is the intersection of `warehouses` and
`product_variants` (composite PK). `inventory_movements` references both plus
an optional `users` actor and a polymorphic document reference
(`doc_type` + `doc_id` + `document_number` snapshot) so any stock change can
be traced back to its sale/PO/receipt/adjustment. `stock_adjustments` also
references warehouse + variant + user.

**Partners.** `customers`/`suppliers` each have 0..N `contacts` and 0..N
`addresses` (exactly-one-party CHECK). `sales.customer_id` is nullable —
walk-in sales store NULL, which keeps the POS fast (no dummy customer row).

**Sales chain.** `sales 1─N sale_items 1─N sale_payments`; a sale may have
0..N `sale_returns`, each with `return_items` pointing back at the original
`sale_items` (so returnable quantity is computable and enforceable).
`quotes 1─N quote_items`; conversion sets `sales.quote_id` (one direction is
enough — no back-pointer needed on quotes).

**Purchasing chain.** `suppliers 1─N purchase_orders 1─N purchase_order_items`;
`purchase_orders 0..1─N goods_receipts` (partial receipts → PO status
`partial`; direct receipts have NULL `purchase_order_id`);
`goods_receipt_items` optionally reference the `purchase_order_items` they
fulfil, and always reference the variant received.

**Security/audit.** `roles 1─N users`, `roles M─N permissions` via
`role_permissions`; `audit_logs` references `users` (SET NULL so logs survive
user deletion).

**Referential actions summary.**
- `ON DELETE CASCADE`: owned children (items, images, barcodes, contacts,
  addresses, role_permissions) — they cannot exist without the parent.
- `ON DELETE RESTRICT`: anything referenced by financial/stock history
  (categories with products, variants on movements, warehouses, suppliers on
  POs) — history must stay intact; use soft delete / `is_active` instead.
- `ON DELETE SET NULL`: optional references (brand, customer on sale, user on
  movement/audit) — the record survives, the optional link is dropped.

---

## 5. Index & Constraint Summary

- **Unique:** document numbers (per table), variant SKU (global, partial),
  barcode code (global), user email (lower), role/permission keys, uom code,
  warehouse code, customer/supplier codes (partial), category name/slug
  (partial), brand name (partial), `inventory(warehouse_id, variant_id)`,
  `role_permissions(role_id, permission_id)`, `document_sequences(doc_type, seq_year)`.
- **FK indexes:** every FK column is indexed (PostgreSQL does not index FKs
  automatically); listed per table in §3.
- **Business query indexes:** `sales(sold_at)` for period reports,
  `sales(status)`, `inventory_movements(variant_id, created_at)` for stock
  history, `expenses(expense_date)`, `quotes(status)`, `purchase_orders(status)`,
  lower(name) on products/customers/suppliers for search.
- **CHECK constraints:** money/qty ≥ 0 (prices, totals, on-hand), qty > 0 on
  document lines, tax_rate 0–100, discount 0–100, status enums, movement_type
  enum, exactly-one-party on contacts/addresses, `qty_received ≤ qty_ordered`.
- **Triggers:** `set_updated_at()` on master/document tables;
  `block_mutation()` makes `inventory_movements` append-only.

---

## 6. Key Transactional Flows

Every flow below runs in **one PostgreSQL transaction** (psycopg connection
from `ctx.POSTGRESQL`; explicit `BEGIN`/`COMMIT`, `ROLLBACK` on any error).

### 6.1 Complete a sale (POS checkout)

```text
BEGIN
  1. number   := next_document_number('sale', year)          -- §7, row-locked
  2. FOR UPDATE inventory rows for (warehouse, each variant) -- lock order: variant_id ASC (deadlock-free)
  3. verify   qty_on_hand - qty_reserved >= qty  for every line   (else ROLLBACK, 409)
  4. INSERT sales(status='completed', totals) + sale_items(snapshots) + sale_payments
  5. UPDATE inventory SET qty_on_hand = qty_on_hand - qty
  6. INSERT inventory_movements(type='sale', qty=-qty, doc=('sale', id, number), user, unit_cost snapshot)
  7. IF payment.method='account' AND customer: UPDATE customers.balance += total
  8. INSERT audit_logs(user, 'create', 'sale', id, number, new_values)
COMMIT
```

### 6.2 Goods receipt (stock in)

```text
BEGIN
  number := next_document_number('receipt', year)
  INSERT goods_receipts(status='completed', po_id?, warehouse, received_by)
  FOR each line:
    INSERT goods_receipt_items(po_item_id?, variant, qty, unit_cost)
    UPDATE inventory SET qty_on_hand = qty_on_hand + qty
    INSERT inventory_movements(type='purchase', qty=+qty, doc=('receipt', id, number), unit_cost)
    IF po_item_id: UPDATE purchase_order_items SET qty_received += qty
  recompute PO status: all items fully received -> 'received', else 'partial'
COMMIT
```

### 6.3 Approve a return (stock back + refund)

```text
BEGIN
  lock sale + its sale_items; verify each return line: qty <= (sold - already returned)
  INSERT sale_returns(status='completed', refund_method, total) + return_items(snapshots)
  FOR each line WHERE restock:
    UPDATE inventory SET qty_on_hand += qty
    INSERT inventory_movements(type='sale_return', qty=+qty, doc=('return', id, number))
  INSERT sale_payments? -> no: refund recorded on the return (refund_method + total);
    optionally INSERT a negative-amount settlement row per accounting preference
  UPDATE sales.status = 'refunded'  (full return)  -- partial returns keep 'completed'
COMMIT
```

### 6.4 Stock adjustment (damage / count)

```text
BEGIN
  number := next_document_number('adjustment', year)
  INSERT stock_adjustments(number, warehouse, variant, qty_change, reason, status='posted', posted_at)
  UPDATE inventory SET qty_on_hand = GREATEST(qty_on_hand + qty_change, 0)
  INSERT inventory_movements(type='adjustment'|'damage'|'count', qty=qty_change, doc=('adjustment', id, number))
COMMIT
```

### 6.5 Quote → sale conversion

```text
BEGIN
  verify quote.status IN ('sent','draft') and valid_until >= today
  INSERT sales(...) reusing quote lines (re-snapshot current prices; warn if changed)
  UPDATE quotes SET status='accepted'; UPDATE sales.quote_id = quote.id
  (stock is NOT reserved at quote time — small retail does not hold stock for quotes)
COMMIT
```

---

## 7. Sequential Document Numbering

Requirement: human-readable, gapless-enough, collision-free numbers
(`SO-2025-00042`) without a separate sequence service.

Design: one row per `(doc_type, year)` in `document_sequences`. Allocation is
a single atomic statement **inside the document's transaction**:

```sql
INSERT INTO document_sequences (doc_type, seq_year, last_number)
VALUES ($1, $2, 1)
ON CONFLICT (doc_type, seq_year)
DO UPDATE SET last_number = document_sequences.last_number + 1
RETURNING last_number;
```

- The `UPDATE ... RETURNING` takes a row lock → concurrent checkouts serialize
  on the same (type, year) row; numbers are never duplicated.
- Per-year reset is natural (year is part of the key).
- A rolled-back transaction consumes a number (gap). Accepted trade-off:
  gaps are normal in accounting documents and the alternative (gapless on
  rollback) would require holding locks across the whole business transaction.
- Formatting happens in the action: `f"{PREFIX}-{year}-{n:05d}"`.

---

## 8. Frontend → Schema Mapping

| Frontend (`src/data/types.ts`) | Schema | Notes |
|---|---|---|
| `Product` (flat) | `products` + `product_variants` + `barcodes` + `product_images` + `units_of_measure` | split: concept vs SKU; barcode/brand became optional in Phase 2, matching the schema |
| `Category`, `Brand` | `product_categories`, `brands` | 1:1 |
| `Customer`, `Supplier` | `customers`, `suppliers` (+ `contacts`, `addresses`) | frontend phone/email are denormalized columns; schema also models multiple contacts |
| `Sale`, `SaleItem` | `sales`, `sale_items`, `sale_payments` | payment method becomes a payment row (split tender possible) |
| `SalesReturn` | `sale_returns`, `return_items` | return lines reference original sale items |
| `Quote`, `QuoteItem` | `quotes`, `quote_items` | + `valid_until`, conversion link |
| `PurchaseOrder`, `PurchaseOrderItem` | `purchase_orders`, `purchase_order_items` | `qty_received` tracked per line |
| `GoodsReceipt`, `GoodsReceiptItem` | `goods_receipts`, `goods_receipt_items` | PO link nullable |
| `StockMovement` | `inventory_movements` | signed qty + doc reference |
| `Barcode` | `barcodes` | per variant, symbology added |
| `Expense` | `expenses` | category enum widened to 9 values |
| `User`, role | `users`, `roles`, `permissions`, `role_permissions` | permission keys added |
| `dashboard` aggregates | computed by `v1/reports` actions | never stored |
| sample-only fields (`rating`, `paymentMix`, `salesTrend`) | — | mock data, not persisted |

---

## 9. Deliberate Limitations (small-retail scope)

- **No batch/serial/lot tracking, no expiry dates** — hardware retail doesn't need them; `stock_adjustments` covers write-offs.
- **No multi-warehouse transfers UI beyond a movement type** — `transfer` exists in the movement enum for a future second location; no transfer-order table yet.
- **No price lists / customer-specific pricing** — single retail price per variant; trade discounts would be a line-level `discount_pct` (already supported).
- **No multi-currency** — EUR only.
- **No stock reservation at quote time** — quotes don't hold stock (documented in §6.5).
- **No over-receipt** on POs (`qty_received ≤ qty_ordered`) — adjust the PO instead; keeps receiving honest.
- **Polymorphic doc references** in `inventory_movements`/`audit_logs` are app-enforced (no DB FK) — the standard trade-off for a generic audit trail.
- **`role_permissions` and `document_sequences`** are the only tables beyond the requested entity list; both are minimal necessities (M:N junction; transactional numbering) and are flagged as such.
