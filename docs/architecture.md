# TrueERP — Backend Architecture

Phase 3 deliverable. Companion files: [`database-design.md`](./database-design.md)
(schema + ER diagram) and [`schema.sql`](./schema.sql) (authoritative DDL).

---

## 1. Scope & Principles

TrueERP is a hardware-store management ERP for a **single small retail
business** (one store, optionally a yard; one currency, EUR; a handful of
staff). The architecture follows three principles:

1. **Serverless-first.** No backend server process. All business logic lives
   in OpenServerless Python actions; the platform owns scaling, routing and
   lifecycle.
2. **PostgreSQL is the only system of record.** Relational data, documents,
   stock ledger and audit trail all live in PostgreSQL. Redis and Milvus are
   strictly optional accelerators — the app must function without them.
3. **Small-retail simplicity.** No microservices, no message queues, no
   event sourcing, no multi-tenancy, no price-list engine. One database,
   one action per resource, transactions instead of sagas.

### Allowed stack (exclusive)

| Layer | Technology |
|---|---|
| Frontend | React 18 + TypeScript + Vite + Tailwind (existing app in `src/`) |
| Backend runtime | Nuvolaris OpenServerless (Apache OpenWhisk web actions) |
| Business logic | Python 3.12 actions (stdlib + runtime-shipped libraries only) |
| Primary database | PostgreSQL via `ctx.POSTGRESQL` (psycopg) |
| Optional | Redis (sessions/cache), Milvus (**not needed** — see §8) |
| Forbidden | MongoDB, hand-written servers, JWT/signing-secret auth, raw `ops action` deploys |

---

## 2. Frontend Analysis (current state)

The frontend (Phase 1–2) is complete and validated:

- **22 pages** under `src/pages/`, routed in `src/App.tsx` (HashRouter):
  Dashboard, POS, Products, ProductDetail, Categories, Brands, Customers,
  CustomerDetail, Suppliers, Sales, SaleDetail, SalesReturns, Quotes,
  PurchaseOrders, GoodsReceiving, Inventory, StockMovements, Barcodes,
  Expenses, Reports, Settings, NotFound.
- **Shared layer:** `DataTable` (search/sort/filter/pagination), `StatCard`,
  `StatusBadge`, hand-built SVG `Charts`, `ProductImage`, layout
  (sidebar/topbar/global search).
- **Data layer:** `src/data/*.ts` mock modules (`catalog`, `partners`,
  `transactions`, `operations`) typed by `types.ts`. The 16 image-catalog
  products (`p-101`…`p-116`) carry extracted photos in `public/products/`.

**What changes in Phase 4+ (wiring):**

| Concern | Today | After backend |
|---|---|---|
| Data source | static `src/data/*` imports | `fetch('/api/my/v1/<action>')` + React Query |
| IDs | strings `p-101`, `c-001` | BIGINT ids serialized as strings in JSON |
| Product shape | flat `Product` | `Product` (concept) + `Variant` (SKU/price/stock) + `Barcode[]` + `Image[]` |
| Auth | none | Redis-backed opaque session (Trustant `auth_setup`) |
| Loading/empty/error states | static | real (skeletons already exist in the design system) |
| Mutations | none (UI-only) | POST/PUT/DELETE per resource with toast feedback |

The mock data layer stays as a **fallback/demo fixture** and as the contract
reference for API shapes; pages migrate to API hooks incrementally, route by
route, starting with POS and Products (the daily-operation critical path).

**Wiring status (Steps 6–15).** The catalog screens (Products, ProductDetail,
Categories, Brands, Barcodes, POS, Topbar global search, Inventory) and the
partner screens (Customers, CustomerDetail, Suppliers, SupplierDetail) are
wired to the live Python actions through the typed client in
`src/lib/api.ts` and the React Query hooks in `src/hooks/useCatalog.ts` and
`src/hooks/usePartners.ts`. The partner screens share one
`PartnerFormDialog` (create/edit with nested contacts and addresses), use
server-driven pagination via `PaginationFooter`, and confirm archive/restore
with `ConfirmDialog`. POS offers quick selection of an existing customer
(`useCustomerOptions`) and shows that customer's balance and available credit.

**Step 12 (POS backend) is live and fully validated over HTTP** — 64/64 checks
in `scripts/validate_step12.py`: `v1/sales` (checkout transaction, history,
detail incl. printable receipt payload, cancellation with full stock
restoration, idempotent replay) and `v1/payment-methods` (configurable tender
registry).

**Step 13 (POS frontend) is live and fully validated over HTTP** — 47/47
checks in `scripts/validate_step13.py`, which replays the exact request
sequence the POS screen performs. The POS now checks out against the real
backend: category chips, a large search field with keyboard-wedge and
type-and-Enter barcode resolution, per-line discount controls, customer
selection, split payments with tendered cash and round-up suggestions
(`PaymentDialog`), server-mirrored totals (`saleLineMath`/`roundCents` in
`src/lib/format.ts` reproduce the backend's Decimal banker's rounding), a
printable receipt preview built from the server's receipt payload
(`ReceiptDialog`), and per-checkout idempotency keys so retries never
double-charge. The Sales/SaleDetail/SalesReturns frontend screens still read
the mock fixtures until the next wiring phase; the checkout API they will
call is already deployed.

**Step 14 (inventory backend) is live and fully validated over HTTP** — 82/82
checks in `scripts/validate_step14.py`. Two new public actions back the
perpetual-inventory model: `v1/inventory` (GET current stock levels per
warehouse with product/variant/search/low-stock filters, cross-warehouse
availability `totals`, and global low/out-of-stock counters; POST the four
stock operations — `entry`, `exit`, `adjustment`, `transfer`) and
`v1/stock-movements` (GET the append-only movement ledger with product,
quantity, type, date, document reference, user and note fields, plus
variant/warehouse/type/doc-type/date-range filters and pagination). Every
operation runs in one PostgreSQL transaction, locks the affected inventory rows
`FOR UPDATE` in deterministic `(warehouse_id, variant_id)` order (deadlock-free
against concurrent transfers and sales), and appends a ledger movement; the
ledger is immutable at the database level (`trg_movements_immutable`) and
read-only over HTTP, so historical movements can never be modified — corrections
are always new compensating movements. An `adjustment` also writes a first-class
`stock_adjustments` correction document (`ADJ-<year>-NNNNN`) carrying the reason
and responsible user. Completing a sale automatically registers a `sale`
movement and cancelling it registers a compensating `sale_return` movement; the
stock invariant `inventory.qty_on_hand == Σ inventory_movements.qty` is proven
per warehouse.

**Step 15 (inventory frontend) is live and fully validated over HTTP** — 52/52
checks in `scripts/validate_step15.py`. The inventory screens are now wired to
the live backend: `Inventory.tsx` is a stock dashboard (low/out-of-stock
counters, a low-stock alert banner, and a per-warehouse stock table with search,
warehouse/low-stock/zero-stock filters, sorting and server-driven pagination)
where every row offers entry/exit/adjustment/transfer actions;
`StockMovements.tsx` is the movement-history ledger with
product/variant/type/doc-type/warehouse/date-range filters; `ProductDetail.tsx`
shows a per-warehouse stock breakdown and the product's complete stock history;
and the sidebar shows a live low-stock alert badge. All four stock operations
share one `StockOperationDialog` (`src/components/inventory/`), and stock levels
always come from `v1/inventory` — never from mock fixtures. Completing a sale
automatically refreshes the inventory and movement caches (`useCreateSale`
invalidates them), and the validation script proves the full loop end to end: a
sale decrements stock and appends a `sale` movement, and cancelling restores
stock with a compensating `sale_return` movement. The only backend addition is
the active warehouse registry (`warehouses[]`) served by `GET /v1/inventory`, so
the frontend never hardcodes warehouse ids.

---

## 3. Request Flow

```
Browser (React, localhost:5173 / vite.<domain>)
   │  fetch("/api/my/v1/<action>", { method, JSON body, Authorization: Bearer <opaque-token> })
   ▼
Trustant Vite proxy  ──/api/my/*──►  OpenServerless API host
   ▼
OpenWhisk web action  (packages/<package>/<action>/__main__.py — generated, never edited)
   ▼
Editable module  packages/<package>/<action>/<module>.py
   │   main(args, ctx)
   │   ├─ parse args (__ow_method, __ow_headers, body/query merge)
   │   ├─ auth: validate opaque token via Redis session (when wired)
   │   ├─ business logic + SQL
   │   └─ ctx.POSTGRESQL (psycopg connection)  ──►  PostgreSQL (<user>_schema)
   ▼
JSON response  { "success": bool, "data": {...}, "error": null|string }
                (wrapper nests module output in "body")
```

Rules that follow from this flow (enforced by the Trustant contract):

- Frontend uses **relative** `/api/my/...` URLs only; actions never call
  siblings through a host.
- Action endpoints are flat and hyphenated: `v1/sales`, `v1/goods-receiving`,
  `v1/stock-movements`. Never nested, never underscores.
- Module return values are application JSON in the standard envelope
  (`{"success": false, "data": {}, "error": "..."}` — see
  `docs/backend-conventions.md` §8); the frontend normalizes
  wrapped/unwrapped payloads.
- Generated `__main__.py` files are never created or edited by hand; service
  wiring comes from `action-add-postgresql` / `action-add-redis` / `auth_setup`.

---

## 4. Action Catalog

### 4.1 Private setup package

| Action | Purpose |
|---|---|
| `setup/database` | Idempotent DDL (the full `docs/schema.sql`), reference seeds (units, roles, permissions, role_permissions, default warehouse STORE, categories, brands), `ON CONFLICT DO NOTHING` everywhere. Run via `ops ide setup` after the watcher deploys. |

### 4.2 Public `v1` package (browser-facing)

| Action | Methods | Responsibility |
|---|---|---|
| `v1/login` | POST | Verify credentials → create Redis opaque session (TTL bounded) → return token + user |
| `v1/logout` | POST | Delete Redis session record |
| `v1/me` | GET | Validate session token → current user + role + permissions |
| `v1/products` | GET, POST, PUT, DELETE | Full catalog CRUD on one action: list (search/category/brand/barcode/stock filters, server pagination), detail (`/{id}`), create (product + first variant + barcode + alt codes + opening stock), update, soft-delete/restore. Prices (cost/retail/minimum), VAT, packaging (`is_package`, `pack_qty`), UoM, variants, barcodes and alternative codes |
| `v1/categories` | GET | Category reference list (read-only for now; CRUD planned) |
| `v1/brands` | GET, POST, PUT, DELETE | Brand CRUD (soft delete, `include_inactive` filter) |
| `v1/units` | GET | Units of measure (read-only reference) |
| `v1/barcodes` | GET, POST, PUT, DELETE | Scanner lookup (`?code=` — matches barcodes **and** alternative codes), registry list, assign, enable/disable, delete |
| `v1/discounts` | GET, POST, PUT, DELETE | Discount rules (percent/fixed, optional category/brand scope) |
| `v1/customers` | GET, POST, PUT, DELETE | Customer CRUD: list (search/type/active filters, server pagination, per-customer sales count + total spent), detail (contacts, billing/shipping addresses, purchase history, returns, total spending, balance, available credit), create/update (contacts + addresses replace), soft-delete/restore. Notes column |
| `v1/suppliers` | GET, POST, PUT, DELETE | Supplier CRUD: list (search/active filters, pagination, PO count + total purchased + supplied-product count), detail (contacts, addresses, recent POs, goods receipts, supplied-product associations derived from PO lines, totals), create/update, soft-delete/restore. Notes column |
| `v1/sales` | GET, POST, PUT | **Checkout transaction** (§5.1): server-side price/discount/VAT/qty recomputation, split payments, walk-in or customer sales, idempotent submission via `idempotency_key`, receipt payload; list (search/status/customer/date/payment filters, server pagination), detail (`/{id}` or `?id=`), `PUT action="cancel"` (restores stock via append-only movements) |
| `v1/payment-methods` | GET, PUT | Configurable tender registry (seeded: cash, card, transfer, account, gift_card); label/description/sort/order/active updates. No create/delete — disabling is preferred so payment history stays intact |
| `v1/sale` | GET, PUT | Detail / status transitions (hold, cancel, refund link) |
| `v1/sales-returns` | GET, POST, PUT | List / create return / approve-return transaction (§5.3) |
| `v1/quotes` | GET, POST, PUT | List / create / status + **convert-to-sale** |
| `v1/purchase-orders` | GET, POST, PUT | List / create / status (draft→ordered→cancelled) |
| `v1/goods-receiving` | GET, POST | List / **receipt transaction** (§5.2) |
| `v1/inventory` | GET, POST | **Perpetual inventory**: GET stock levels per warehouse (on-hand, reserved, available, reorder flag, low-stock filter, cross-warehouse availability `totals`, global low/out-of-stock counters, and the active `warehouses[]` registry); POST the four stock operations `entry`/`exit`/`adjustment`/`transfer` in one transaction with deterministic `(warehouse_id, variant_id)` row locking, append-only ledger movements, and an `ADJ-<year>-NNNNN` correction document (reason + responsible user) for adjustments |
| `v1/stock-movements` | GET | Append-only movement ledger (product, quantity, type, date, document reference, user, note); filters variant/warehouse/type/doc-type/date-range, server pagination. Read-only over HTTP — historical movements are immutable (`trg_movements_immutable`) |
| `v1/stock-adjustments` | — | Adjustments are posted through `v1/inventory` (`operation="adjustment"`), which writes the `stock_adjustments` correction document and a ledger movement; no separate action is needed |
| `v1/expenses` | GET, POST, PUT, DELETE | Expense CRUD |
| `v1/reports` | GET | Aggregates: dashboard KPIs, sales trend, top products, low stock, expense summary, payment mix |
| `v1/users` | GET, POST, PUT | Staff management (role assignment; admin permission required) |
| `v1/settings` | GET, PUT | Store profile (name, VAT, address, tax defaults) — small `settings` JSONB table or fixed row |

**Implemented and deployed (13):** `setup/database`, `v1/products`,
`v1/categories`, `v1/brands`, `v1/units`, `v1/barcodes`, `v1/discounts`,
`v1/customers`, `v1/suppliers`, `v1/sales`, `v1/payment-methods`,
`v1/inventory`, `v1/stock-movements`.
All other rows above are the planned catalog for later phases.

Conventions:

- **One action per resource**, branching on `__ow_method` (GET/POST/PUT/DELETE)
  — fewer endpoints, less wrapper churn.
- List endpoints accept `q`, `page`, `pageSize`, `sort`, `filter` query params
  and return `data: { items: [...], total: <int> }` inside the standard
  `{success, data, error}` envelope.
- Every mutating action checks the session → role → permission before touching
  the database, and writes an `audit_logs` row in the same transaction.
- Errors return `{"success": false, "data": {}, "error": "<message>"}`;
  HTTP status stays 200 (wrapper nests payloads) — the frontend keys on
  `success`/`error`.

### 4.3 Authentication wiring

Per the Trustant contract: create the full auth endpoint set
(`v1/login`, `v1/logout`, `v1/me`, plus every protected resource action), then
call `auth_setup` **once** with the complete set. It atomically adds Redis
wiring (opaque tokens, `ctx.REDIS_PREFIX` keys, bounded TTL). No JWT, no
application signing secret. If Redis is unavailable in an environment, the
documented fallback is a DB-backed session table — but the target deployment
uses Redis, and the schema above stays Redis-free either way.

---

## 5. Data Access & Transaction Patterns

### 5.1 Connection & transaction discipline

```python
def main(args, ctx=None):
    conn = ctx.POSTGRESQL            # live psycopg connection from the wrapper
    try:
        conn.autocommit = False
        with conn.cursor() as cur:
            ...                      # all statements for one business operation
        conn.commit()
    except Exception:
        conn.rollback()
        raise
```

- **One business operation = one transaction.** Checkout, receipt, return
  approval and adjustment each run as a single unit (§6 of the design doc).
- **Row locking:** inventory rows are locked with `SELECT ... FOR UPDATE`
  ordered by `variant_id ASC` to prevent deadlocks under concurrent checkouts.
- **Availability is checked under the lock**, then decremented — no
  check-then-act race.
- **Idempotency keys** are unnecessary at this scale; document numbers from
  `document_sequences` already prevent duplicate postings (a retried checkout
  would fail the stock check or produce a distinct number — the POS disables
  the button during the request).

### 5.2 Stock invariant

```
inventory.qty_on_hand  ==  Σ inventory_movements.qty   (per warehouse × variant)
```

The ledger is append-only (DB trigger blocks UPDATE/DELETE). The `inventory`
table is a cache updated in the same transaction. A reconciliation query
(diff of ledger sum vs cache) is exposed in `v1/reports` for health checks —
cheap insurance for a perpetual-inventory system.

### 5.3 Money & quantity arithmetic

All money math uses `NUMERIC` end-to-end (Python `decimal` or SQL numeric
literals — never float). Line totals are computed in SQL
(`qty * unit_price * (1 - discount_pct/100)`) and stored on the line, so
documents are self-contained and reports never re-join live prices.

---

## 6. Document Numbering

Transactionally allocated per `(doc_type, year)` from `document_sequences`
(§7 of the design doc): `INSERT ... ON CONFLICT DO UPDATE ... RETURNING
last_number` inside the document's transaction, formatted as
`SO-2025-00042`. Gaps on rollback are accepted and documented.

---

## 7. Images

`product_images` stores **references** (`url`, e.g. `/products/0101-claw-hammer.png`),
not binaries — the 16 extracted crops already live in `public/` and are served
by the app host. Binary uploads would require object storage; with the allowed
stack restricted to React/OpenServerless/Python/PostgreSQL, upload support is
out of scope for Phase 4 and the schema stays reference-only (a future
`action-add-s3` wiring could switch `url` to bucket objects without schema
change).

---

## 8. Redis & Milvus — optional, and why

- **Redis (optional):** used for (a) opaque session tokens — provided by
  `auth_setup` wiring, keys built from `ctx.REDIS_PREFIX`; (b) short-TTL
  caches for report aggregates (`v1/reports`, 60 s) if load ever justifies it.
  No business state lives in Redis; losing it only logs users out.
- **Milvus (not needed):** the catalog is ~60 SKUs with structured search
  (name, SKU, barcode, category). PostgreSQL `ILIKE` + lower-indexes cover it.
  Semantic/vector search would only pay off at catalog scale or for natural-
  language lookup — explicitly excluded to avoid enterprise complexity.

---

## 9. Reporting

Reports are **SQL aggregates inside actions**, not a separate analytics
system:

- Dashboard KPIs: today/week/month revenue, ticket count, low-stock count,
  open POs — one `v1/reports?view=dashboard` call.
- Sales trend / top products / category mix / payment mix / expense summary:
  parameterized aggregate queries with date bounds.
- Stock valuation: `inventory × variant.cost_price`.
- All read-only; safe to cache in Redis later without correctness concerns.

---

## 10. Deployment & Operations

1. Actions are created/updated through the OpenServerless MCP tools; the
   managed `ops ide devel` watcher owns packaging/deployment.
2. `setup/database` runs via `ops ide setup` after the checker passes —
   idempotent, so re-running is safe and a fresh instance reproduces the
   exact state (schema + seeds).
3. Validation per change batch: `check_openserverless_actions.sh`, then
   bounded HTTP checks against `http://localhost:5173/api/my/v1/<action>`.
4. Backups/restore are platform concerns (PostgreSQL service), not app code.

---

## 11. Explicitly Excluded (anti-scope)

Multi-tenancy · microservices · event sourcing · CQRS · message queues ·
batch/serial/lot tracking · expiry management · multi-currency · price-list
engine · customer-specific pricing · warehouse transfer orders · full-text
search engine · GraphQL · WebSockets · JWT auth · MongoDB · hand-written
servers. Each is a real enterprise feature that a single-store hardware
retail does not need; the schema leaves clean seams (movement types,
discount_pct, JSONB attributes) if any ever becomes necessary.
