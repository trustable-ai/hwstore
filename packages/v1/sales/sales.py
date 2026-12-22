"""
v1/sales — Point of Sale and sales management API.

Public action. One endpoint, branched on __ow_method:

  GET    /api/my/v1/sales               sale history (search, filter, paginate)
  GET    /api/my/v1/sales?id=<id>       sale detail (items, payments, receipt)
  POST   /api/my/v1/sales               create + checkout a sale (atomic)
  PUT    /api/my/v1/sales               cancel a sale (action="cancel")

POST body (checkout):
  items            [ {variant_id, qty, unit_price?, discount_pct?, tax_rate?}, ... ]
  payments         [ {method, amount, tendered?, reference?}, ... ]   (split allowed)
  customer_id      optional; omit for an anonymous walk-in sale
  warehouse_id     optional; defaults to the default/first active warehouse
  note             optional free-text note (max 2000 chars)
  idempotency_key  optional; replaying the same key returns the existing sale

Every price, discount, tax rate and quantity is validated and recomputed
server-side; the client never dictates stored totals. The whole checkout runs
in ONE PostgreSQL transaction covering sales + sale_items + sale_payments +
inventory + inventory_movements, so a failure anywhere leaves no partial sale.

Duplicate-submission prevention: an optional idempotency_key is enforced by a
partial unique index (uq_sales_idempotency_key). A replayed checkout returns
the already-created sale instead of charging stock twice.

List query parameters:
  q                 search sale number / customer name / customer code
  status            held | completed | refunded | cancelled
  customer_id       filter by customer
  date_from         YYYY-MM-DD  (inclusive, by sold_at date)
  date_to           YYYY-MM-DD  (inclusive, by sold_at date)
  payment_method    filter by payment method code
  sort              sold_at | total | number        (default sold_at)
  order             asc | desc                      (default desc)
  page              1-based page number             (default 1)
  per_page          page size, 1..100               (default 20)

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json
import re
from decimal import Decimal, InvalidOperation


RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

SALE_STATUSES = ("held", "completed", "refunded", "cancelled")
CANCELABLE_STATUSES = ("held", "completed")

SORT_COLUMNS = {
    "sold_at": "s.sold_at",
    "total": "s.total",
    "number": "s.number",
}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Money is quantized to cents, matching the seed helpers in setup/database.
_CENTS = Decimal("0.01")


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/sales] {}".format(message), flush=True)


def ok(data):
    return {"success": True, "data": data, "error": None}


def fail(error):
    return {"success": False, "data": {}, "error": str(error)}


def request_method(args):
    return (args.get("__ow_method") or args.get("method") or "GET").upper()


def request_data(args):
    data = dict(args) if isinstance(args, dict) else {}
    body = data.get("body")
    if isinstance(body, str):
        try:
            body = json.loads(body)
        except Exception:
            body = {}
    merged = dict(body) if isinstance(body, dict) else {}
    merged.update({k: v for k, v in data.items() if k not in RESERVED_KEYS})
    return merged


def _clean_str(value):
    if value is None:
        return None
    s = str(value).strip()
    return s or None


def _to_int(value):
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _to_decimal(value):
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return None


def _num(value):
    """NUMERIC -> float for JSON (Decimal is not JSON-serializable)."""
    if value is None:
        return None
    return float(value)


def _dt(value):
    """TIMESTAMPTZ -> ISO-8601 string for JSON."""
    if value is None:
        return None
    return value.isoformat()


def _money(value):
    return value.quantize(_CENTS)


def _line_totals(qty, unit_price, discount_pct, tax_rate):
    """Recompute one line's money server-side.

    Mirrors the seed math in setup/database: line_subtotal is net of the line
    discount, tax is added on top, and the discount amount is tracked
    separately for the sale-level discount_total.
    Returns (line_subtotal, line_tax, line_total, discount_amount).
    """
    gross = qty * unit_price
    line_sub = (gross * (Decimal(1) - discount_pct / Decimal(100))).quantize(_CENTS)
    discount_amount = (gross * discount_pct / Decimal(100)).quantize(_CENTS)
    line_tax = (line_sub * tax_rate / Decimal(100)).quantize(_CENTS)
    line_total = line_sub + line_tax
    return line_sub, line_tax, line_total, discount_amount


def _resolve_sale_id(args, data):
    """Resolve the sale id from body/query first, then the URL path."""
    for key in ("id", "sale_id"):
        value = data.get(key)
        if value not in (None, ""):
            return _to_int(value)
    raw_path = str(args.get("__ow_path") or args.get("path") or "").strip("/")
    if not raw_path:
        return None
    parts = [part for part in raw_path.split("/") if part]
    if not parts:
        return None
    if "sales" in parts:
        index = parts.index("sales")
        if index + 1 < len(parts):
            return _to_int(parts[index + 1])
    return _to_int(parts[-1])


def _resolve_warehouse(cur, warehouse_id):
    if warehouse_id:
        cur.execute(
            "SELECT id, code, name, address FROM warehouses "
            "WHERE id = %s AND is_active = TRUE",
            (warehouse_id,),
        )
        row = cur.fetchone()
        if not row:
            raise _ValidationError("warehouse not found or inactive: {}".format(warehouse_id))
        return {"id": row[0], "code": row[1], "name": row[2], "address": row[3]}
    cur.execute(
        "SELECT id, code, name, address FROM warehouses "
        "WHERE is_active = TRUE ORDER BY is_default DESC, id ASC LIMIT 1",
    )
    row = cur.fetchone()
    if not row:
        raise _ValidationError("no active warehouse is available")
    return {"id": row[0], "code": row[1], "name": row[2], "address": row[3]}


def _resolve_customer(cur, customer_id):
    if not customer_id:
        return None
    cur.execute(
        "SELECT id, code, name FROM customers "
        "WHERE id = %s AND is_active = TRUE AND deleted_at IS NULL",
        (customer_id,),
    )
    row = cur.fetchone()
    if not row:
        raise _ValidationError("customer not found or inactive: {}".format(customer_id))
    return {"id": row[0], "code": row[1], "name": row[2]}


def _resolve_variants(cur, variant_ids):
    """Batch-load and return {variant_id: row} for the given ids."""
    if not variant_ids:
        return {}
    cur.execute(
        "SELECT v.id, v.sku, v.retail_price, v.cost_price, v.min_price, "
        "v.is_active, v.deleted_at, v.uom_id, "
        "p.name, p.tax_rate, p.is_active, p.deleted_at, "
        "u.code, u.name "
        "FROM product_variants v "
        "JOIN products p ON p.id = v.product_id "
        "JOIN units_of_measure u ON u.id = v.uom_id "
        "WHERE v.id = ANY(%s)",
        (list(variant_ids),),
    )
    result = {}
    for row in cur.fetchall():
        result[row[0]] = {
            "id": row[0],
            "sku": row[1],
            "retail_price": row[2],
            "cost_price": row[3],
            "min_price": row[4],
            "is_active": row[5],
            "deleted_at": row[6],
            "uom_id": row[7],
            "product_name": row[8],
            "tax_rate": row[9],
            "product_is_active": row[10],
            "product_deleted_at": row[11],
            "uom_code": row[12],
            "uom_name": row[13],
        }
    return result


def _parse_items(cur, items_raw):
    """Validate + price every cart line. Raises _ValidationError on any issue."""
    variant_ids = []
    for item in items_raw:
        if not isinstance(item, dict):
            raise _ValidationError("each item must be an object")
        vid = _to_int(item.get("variant_id"))
        if not vid:
            raise _ValidationError("each item requires a variant_id")
        variant_ids.append(vid)

    variants_map = _resolve_variants(cur, list(set(variant_ids)))

    lines = []
    for item in items_raw:
        vid = _to_int(item.get("variant_id"))
        variant = variants_map.get(vid)
        if not variant:
            raise _ValidationError("product variant not found: {}".format(vid))
        if variant["deleted_at"] is not None or not variant["is_active"]:
            raise _ValidationError(
                "product is not available for sale: {}".format(variant["product_name"]))
        if variant["product_deleted_at"] is not None or not variant["product_is_active"]:
            raise _ValidationError(
                "product is not available for sale: {}".format(variant["product_name"]))

        qty = _to_decimal(item.get("qty"))
        if qty is None:
            raise _ValidationError("each item requires a numeric qty")
        if qty <= 0:
            raise _ValidationError("qty must be greater than 0")
        if qty > Decimal("999999.999"):
            raise _ValidationError("qty is too large")

        raw_unit_price = item.get("unit_price")
        if raw_unit_price is None or raw_unit_price == "":
            unit_price = variant["retail_price"]
        else:
            unit_price = _to_decimal(raw_unit_price)
            if unit_price is None:
                raise _ValidationError("unit_price must be a number")
            if unit_price < 0:
                raise _ValidationError("unit_price must be >= 0")

        raw_discount = item.get("discount_pct")
        if raw_discount is None or raw_discount == "":
            discount_pct = Decimal(0)
        else:
            discount_pct = _to_decimal(raw_discount)
            if discount_pct is None:
                raise _ValidationError("discount_pct must be a number")
            if discount_pct < 0 or discount_pct > 100:
                raise _ValidationError("discount_pct must be between 0 and 100")

        raw_tax = item.get("tax_rate")
        if raw_tax is None or raw_tax == "":
            tax_rate = variant["tax_rate"]
        else:
            tax_rate = _to_decimal(raw_tax)
            if tax_rate is None:
                raise _ValidationError("tax_rate must be a number")
            if tax_rate < 0 or tax_rate > 100:
                raise _ValidationError("tax_rate must be between 0 and 100")

        # Enforce the variant minimum selling price after the line discount.
        if variant["min_price"] is not None:
            effective_unit = unit_price * (Decimal(1) - discount_pct / Decimal(100))
            if effective_unit < variant["min_price"]:
                raise _ValidationError(
                    "price for {} is below its minimum selling price".format(
                        variant["product_name"]))

        line_sub, line_tax, line_total, discount_amount = _line_totals(
            qty, unit_price, discount_pct, tax_rate)

        lines.append({
            "variant_id": vid,
            "product_name": variant["product_name"],
            "sku": variant["sku"],
            "qty": qty,
            "unit_price": unit_price,
            "discount_pct": discount_pct,
            "tax_rate": tax_rate,
            "line_subtotal": line_sub,
            "line_tax": line_tax,
            "line_total": line_total,
            "discount_amount": discount_amount,
            "cost_price": variant["cost_price"],
            "uom_code": variant["uom_code"],
            "uom_name": variant["uom_name"],
        })

    if not lines:
        raise _ValidationError("items must be a non-empty list")
    return lines


def _sum_lines(lines):
    subtotal = Decimal(0)
    discount_total = Decimal(0)
    tax_total = Decimal(0)
    for line in lines:
        subtotal += line["line_subtotal"]
        discount_total += line["discount_amount"]
        tax_total += line["line_tax"]
    return subtotal, discount_total, tax_total


def _parse_payments(cur, payments_raw, total, customer):
    """Validate payment lines; the sum must equal the sale total exactly."""
    cur.execute("SELECT code FROM payment_methods WHERE is_active = TRUE")
    active_methods = set(row[0] for row in cur.fetchall())

    payments = []
    for item in payments_raw:
        if not isinstance(item, dict):
            raise _ValidationError("each payment must be an object")
        method = _clean_str(item.get("method"))
        if not method:
            raise _ValidationError("each payment requires a method")
        if method not in active_methods:
            raise _ValidationError("payment method is not available: {}".format(method))

        amount = _to_decimal(item.get("amount"))
        if amount is None:
            raise _ValidationError("each payment requires a numeric amount")
        amount = _money(amount)
        if amount <= 0:
            raise _ValidationError("payment amount must be greater than 0")

        raw_tendered = item.get("tendered")
        if raw_tendered is None or raw_tendered == "":
            tendered = None
        else:
            tendered = _to_decimal(raw_tendered)
            if tendered is None:
                raise _ValidationError("tendered must be a number")
            tendered = _money(tendered)
            if tendered < amount:
                raise _ValidationError("tendered cannot be less than the payment amount")

        reference = _clean_str(item.get("reference"))
        if reference is not None and len(reference) > 200:
            raise _ValidationError("payment reference is too long (max 200)")

        if method == "account" and not customer:
            raise _ValidationError("account payments require a customer")

        payments.append({
            "method": method,
            "amount": amount,
            "tendered": tendered,
            "reference": reference,
        })

    payment_total = sum((p["amount"] for p in payments), Decimal(0))
    if payment_total != total:
        raise _ValidationError(
            "payments total ({}) does not match the sale total ({})".format(
                payment_total, total))
    return payments


def _next_sale_number(cur, year):
    """Atomically allocate the next SO-<year>-NNNNN number (collision-safe)."""
    cur.execute(
        "INSERT INTO document_sequences (doc_type, seq_year, last_number) "
        "VALUES ('sale', %s, 1) "
        "ON CONFLICT (doc_type, seq_year) "
        "DO UPDATE SET last_number = document_sequences.last_number + 1 "
        "RETURNING last_number",
        (year,),
    )
    n = cur.fetchone()[0]
    number = "SO-{}-{:05d}".format(year, n)
    # Defensive: skip any number already present (e.g. legacy seeded rows).
    for _ in range(1000):
        cur.execute("SELECT 1 FROM sales WHERE number = %s", (number,))
        if not cur.fetchone():
            return number
        cur.execute(
            "UPDATE document_sequences SET last_number = last_number + 1 "
            "WHERE doc_type = 'sale' AND seq_year = %s RETURNING last_number",
            (year,),
        )
        n = cur.fetchone()[0]
        number = "SO-{}-{:05d}".format(year, n)
    raise _ValidationError("unable to allocate a sale number")


def _insert_sale(cur, sale_number, sold_at, customer_id, warehouse_id,
                 subtotal, discount_total, tax_total, total, note, idempotency_key):
    """Insert the sale header. Returns the new id, or None on idempotency replay."""
    if idempotency_key:
        cur.execute(
            "INSERT INTO sales (number, sold_at, customer_id, warehouse_id, status, "
            "subtotal, discount_total, tax_total, total, note, idempotency_key) "
            "VALUES (%s, %s, %s, %s, 'completed', %s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL "
            "DO NOTHING RETURNING id",
            (sale_number, sold_at, customer_id, warehouse_id, subtotal,
             discount_total, tax_total, total, note, idempotency_key),
        )
    else:
        cur.execute(
            "INSERT INTO sales (number, sold_at, customer_id, warehouse_id, status, "
            "subtotal, discount_total, tax_total, total, note, idempotency_key) "
            "VALUES (%s, %s, %s, %s, 'completed', %s, %s, %s, %s, %s, NULL) RETURNING id",
            (sale_number, sold_at, customer_id, warehouse_id, subtotal,
             discount_total, tax_total, total, note),
        )
    row = cur.fetchone()
    return row[0] if row else None


def _insert_items(cur, sale_id, lines):
    for line in lines:
        cur.execute(
            "INSERT INTO sale_items (sale_id, variant_id, product_name, sku, qty, "
            "unit_price, discount_pct, tax_rate, line_subtotal, line_tax, line_total) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (sale_id, line["variant_id"], line["product_name"], line["sku"],
             line["qty"], line["unit_price"], line["discount_pct"], line["tax_rate"],
             line["line_subtotal"], line["line_tax"], line["line_total"]),
        )


def _insert_payments(cur, sale_id, payments):
    for p in payments:
        cur.execute(
            "INSERT INTO sale_payments (sale_id, method, amount, tendered, reference) "
            "VALUES (%s, %s, %s, %s, %s)",
            (sale_id, p["method"], p["amount"], p["tendered"], p["reference"]),
        )


def _apply_inventory(cur, warehouse_id, sale_id, sale_number, lines):
    """Decrement stock and append immutable sale movements, one transaction."""
    qty_by_variant = {}
    cost_by_variant = {}
    for line in lines:
        vid = line["variant_id"]
        qty_by_variant[vid] = qty_by_variant.get(vid, Decimal(0)) + line["qty"]
        cost_by_variant[vid] = line["cost_price"]

    # Lock inventory rows in a deterministic order to avoid deadlocks.
    for vid in sorted(qty_by_variant.keys()):
        need = qty_by_variant[vid]
        cur.execute(
            "SELECT qty_on_hand FROM inventory "
            "WHERE warehouse_id = %s AND variant_id = %s FOR UPDATE",
            (warehouse_id, vid),
        )
        row = cur.fetchone()
        on_hand = row[0] if row else Decimal(0)
        if on_hand < need:
            raise _ValidationError(
                "insufficient stock for variant {}: available {}, requested {}".format(
                    vid, on_hand, need))
        cur.execute(
            "UPDATE inventory SET qty_on_hand = qty_on_hand - %s "
            "WHERE warehouse_id = %s AND variant_id = %s",
            (need, warehouse_id, vid),
        )
        cur.execute(
            "INSERT INTO inventory_movements (warehouse_id, variant_id, "
            "movement_type, qty, doc_type, doc_id, document_number, unit_cost, note) "
            "VALUES (%s, %s, 'sale', %s, 'sale', %s, %s, %s, %s)",
            (warehouse_id, vid, -need, sale_id, sale_number,
             cost_by_variant[vid], "POS sale {}".format(sale_number)),
        )


def _find_sale_by_idempotency_key(conn, idempotency_key):
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM sales WHERE idempotency_key = %s", (idempotency_key,))
        row = cur.fetchone()
    try:
        conn.commit()
    except Exception:
        pass
    return row[0] if row else None


def _create(conn, data):
    items_raw = data.get("items")
    payments_raw = data.get("payments")
    if not isinstance(items_raw, list) or not items_raw:
        return fail("items must be a non-empty list")
    if not isinstance(payments_raw, list) or not payments_raw:
        return fail("payments must be a non-empty list")

    customer_id = _to_int(data.get("customer_id"))
    warehouse_id = _to_int(data.get("warehouse_id"))
    note = _clean_str(data.get("note"))
    idempotency_key = _clean_str(data.get("idempotency_key"))
    if note is not None and len(note) > 2000:
        return fail("note is too long (max 2000)")
    if idempotency_key is not None and len(idempotency_key) > 100:
        return fail("idempotency_key is too long (max 100)")

    # Idempotency pre-check: a replayed checkout returns the existing sale.
    if idempotency_key:
        existing_id = _find_sale_by_idempotency_key(conn, idempotency_key)
        if existing_id:
            try:
                conn.rollback()
            except Exception:
                pass
            _log("duplicate checkout suppressed (idempotency_key={})".format(idempotency_key))
            return _detail(conn, existing_id, duplicate=True)

    duplicate_key = None
    sale_id = None
    sale_number = None
    try:
        with conn.cursor() as cur:
            warehouse = _resolve_warehouse(cur, warehouse_id)
            customer = _resolve_customer(cur, customer_id)
            lines = _parse_items(cur, items_raw)
            subtotal, discount_total, tax_total = _sum_lines(lines)
            total = subtotal + tax_total
            payments = _parse_payments(cur, payments_raw, total, customer)

            cur.execute("SELECT now()")
            sold_at = cur.fetchone()[0]
            sale_number = _next_sale_number(cur, sold_at.year)

            sale_id = _insert_sale(cur, sale_number, sold_at, customer_id,
                                   warehouse["id"], subtotal, discount_total,
                                   tax_total, total, note, idempotency_key)
            if sale_id is None:
                # Concurrent duplicate: the unique idempotency index rejected us.
                duplicate_key = idempotency_key
            else:
                _insert_items(cur, sale_id, lines)
                _insert_payments(cur, sale_id, payments)
                _apply_inventory(cur, warehouse["id"], sale_id, sale_number, lines)

        if duplicate_key is not None:
            try:
                conn.rollback()
            except Exception:
                pass
            existing_id = _find_sale_by_idempotency_key(conn, duplicate_key)
            if existing_id:
                return _detail(conn, existing_id, duplicate=True)
            return fail("duplicate checkout detected but the original sale is missing")

        conn.commit()
        _log("created sale {} (id={}, total={})".format(sale_number, sale_id, total))
        return _detail(conn, sale_id)
    except _ValidationError as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        return fail(str(exc))
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("FAILED create: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))


def _detail(conn, sale_id, duplicate=False):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT id, number, sold_at, status, subtotal, discount_total, tax_total, "
            "total, note, customer_id, warehouse_id, created_at, updated_at "
            "FROM sales WHERE id = %s",
            (sale_id,),
        )
        srow = cur.fetchone()
        if not srow:
            try:
                conn.commit()
            except Exception:
                pass
            return fail("sale not found: {}".format(sale_id))

        customer = None
        if srow[9]:
            cur.execute(
                "SELECT id, code, name FROM customers WHERE id = %s", (srow[9],))
            crow = cur.fetchone()
            if crow:
                customer = {"id": crow[0], "code": crow[1], "name": crow[2]}

        cur.execute(
            "SELECT id, code, name, address FROM warehouses WHERE id = %s",
            (srow[10],))
        wrow = cur.fetchone()
        warehouse = None
        if wrow:
            warehouse = {"id": wrow[0], "code": wrow[1], "name": wrow[2], "address": wrow[3]}

        cur.execute(
            "SELECT si.id, si.variant_id, si.product_name, si.sku, si.qty, "
            "si.unit_price, si.discount_pct, si.tax_rate, si.line_subtotal, "
            "si.line_tax, si.line_total, u.code, u.name "
            "FROM sale_items si "
            "JOIN product_variants v ON v.id = si.variant_id "
            "JOIN units_of_measure u ON u.id = v.uom_id "
            "WHERE si.sale_id = %s ORDER BY si.id",
            (sale_id,),
        )
        items = []
        for r in cur.fetchall():
            items.append({
                "id": r[0],
                "variant_id": r[1],
                "product_name": r[2],
                "sku": r[3],
                "qty": _num(r[4]),
                "unit_price": _num(r[5]),
                "discount_pct": _num(r[6]),
                "tax_rate": _num(r[7]),
                "line_subtotal": _num(r[8]),
                "line_tax": _num(r[9]),
                "line_total": _num(r[10]),
                "unit": r[11],
                "unit_name": r[12],
            })

        cur.execute(
            "SELECT id, method, amount, tendered, reference, paid_at "
            "FROM sale_payments WHERE sale_id = %s ORDER BY id",
            (sale_id,),
        )
        payments = []
        payment_total = Decimal(0)
        change_due = Decimal(0)
        for r in cur.fetchall():
            amount = r[2]
            tendered = r[3]
            payment_total += amount
            if tendered is not None and tendered > amount:
                change_due += (tendered - amount)
            payments.append({
                "id": r[0],
                "method": r[1],
                "amount": _num(amount),
                "tendered": _num(tendered),
                "reference": r[4],
                "paid_at": _dt(r[5]),
            })

    try:
        conn.commit()
    except Exception:
        pass

    receipt = {
        "number": srow[1],
        "sold_at": _dt(srow[2]),
        "store": {
            "name": warehouse["name"] if warehouse else None,
            "address": warehouse["address"] if warehouse else None,
        },
        "customer": customer,
        "items": [
            {
                "product_name": it["product_name"],
                "sku": it["sku"],
                "qty": it["qty"],
                "unit": it["unit"],
                "unit_price": it["unit_price"],
                "discount_pct": it["discount_pct"],
                "tax_rate": it["tax_rate"],
                "line_total": it["line_total"],
            }
            for it in items
        ],
        "subtotal": _num(srow[4]),
        "discount_total": _num(srow[5]),
        "tax_total": _num(srow[6]),
        "total": _num(srow[7]),
        "payments": [
            {
                "method": p["method"],
                "amount": p["amount"],
                "tendered": p["tendered"],
                "change": (p["tendered"] - p["amount"])
                if p["tendered"] is not None else None,
            }
            for p in payments
        ],
        "change_due": _num(change_due),
    }

    data = {
        "id": srow[0],
        "number": srow[1],
        "sold_at": _dt(srow[2]),
        "status": srow[3],
        "customer": customer,
        "warehouse": warehouse,
        "subtotal": _num(srow[4]),
        "discount_total": _num(srow[5]),
        "tax_total": _num(srow[6]),
        "total": _num(srow[7]),
        "note": srow[8],
        "items": items,
        "payments": payments,
        "payment_total": _num(payment_total),
        "change_due": _num(change_due),
        "receipt": receipt,
        "created_at": _dt(srow[11]),
        "updated_at": _dt(srow[12]),
        "duplicate": duplicate,
    }
    return ok(data)


def _list(conn, data):
    q = _clean_str(data.get("q"))
    status = _clean_str(data.get("status"))
    customer_id = _to_int(data.get("customer_id"))
    date_from = _clean_str(data.get("date_from"))
    date_to = _clean_str(data.get("date_to"))
    payment_method = _clean_str(data.get("payment_method"))
    sort = _clean_str(data.get("sort")) or "sold_at"
    order = (_clean_str(data.get("order")) or "desc").lower()
    page = _to_int(data.get("page")) or 1
    per_page = _to_int(data.get("per_page")) or 20
    page = max(1, page)
    per_page = max(1, min(100, per_page))

    if status and status not in SALE_STATUSES:
        return fail("status must be one of {}".format(", ".join(SALE_STATUSES)))
    if date_from and not DATE_RE.match(date_from):
        return fail("date_from must be YYYY-MM-DD")
    if date_to and not DATE_RE.match(date_to):
        return fail("date_to must be YYYY-MM-DD")
    if sort not in SORT_COLUMNS:
        sort = "sold_at"
    if order not in ("asc", "desc"):
        order = "desc"

    where = []
    params = []
    if q:
        where.append("(s.number ILIKE %s OR c.name ILIKE %s OR c.code ILIKE %s)")
        like = "%{}%".format(q)
        params.extend([like, like, like])
    if status:
        where.append("s.status = %s")
        params.append(status)
    if customer_id:
        where.append("s.customer_id = %s")
        params.append(customer_id)
    if date_from:
        where.append("s.sold_at::date >= %s::date")
        params.append(date_from)
    if date_to:
        where.append("s.sold_at::date <= %s::date")
        params.append(date_to)
    if payment_method:
        where.append(
            "EXISTS (SELECT 1 FROM sale_payments sp "
            "WHERE sp.sale_id = s.id AND sp.method = %s)")
        params.append(payment_method)

    where_sql = (" WHERE " + " AND ".join(where)) if where else ""
    order_col = SORT_COLUMNS[sort]
    order_dir = "ASC" if order == "asc" else "DESC"

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM sales s "
                "LEFT JOIN customers c ON c.id = s.customer_id" + where_sql,
                tuple(params),
            )
            total = cur.fetchone()[0]

            offset = (page - 1) * per_page
            cur.execute(
                "SELECT s.id, s.number, s.sold_at, s.status, s.subtotal, "
                "s.discount_total, s.tax_total, s.total, s.customer_id, c.code, "
                "c.name, (SELECT count(*) FROM sale_items si WHERE si.sale_id = s.id) "
                "AS item_count, w.code, w.name "
                "FROM sales s "
                "LEFT JOIN customers c ON c.id = s.customer_id "
                "JOIN warehouses w ON w.id = s.warehouse_id" + where_sql +
                " ORDER BY {} {}, s.id {} LIMIT %s OFFSET %s".format(
                    order_col, order_dir, order_dir),
                tuple(params) + (per_page, offset),
            )
            rows = cur.fetchall()
        try:
            conn.commit()
        except Exception:
            pass
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("FAILED list: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))

    items = []
    for r in rows:
        customer = None
        if r[8]:
            customer = {"id": r[8], "code": r[9], "name": r[10]}
        items.append({
            "id": r[0],
            "number": r[1],
            "sold_at": _dt(r[2]),
            "status": r[3],
            "customer": customer,
            "warehouse": {"code": r[12], "name": r[13]},
            "subtotal": _num(r[4]),
            "discount_total": _num(r[5]),
            "tax_total": _num(r[6]),
            "total": _num(r[7]),
            "item_count": r[11],
        })

    total_pages = (total + per_page - 1) // per_page if per_page else 0
    return ok({
        "items": items,
        "total": total,
        "page": page,
        "per_page": per_page,
        "total_pages": total_pages,
    })


def _cancel(conn, args, data):
    sale_id = _resolve_sale_id(args, data)
    if not sale_id:
        return fail("sale id is required")
    reason = _clean_str(data.get("reason"))
    if reason is not None and len(reason) > 500:
        return fail("reason is too long (max 500)")

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, number, status, warehouse_id FROM sales "
                "WHERE id = %s FOR UPDATE",
                (sale_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("sale not found: {}".format(sale_id))
            status = row[2]
            if status == "cancelled":
                raise _ValidationError("sale is already cancelled")
            if status == "refunded":
                raise _ValidationError("sale is refunded; process a return instead")
            if status not in CANCELABLE_STATUSES:
                raise _ValidationError(
                    "sale cannot be cancelled in status {}".format(status))

            sale_number = row[1]
            warehouse_id = row[3]

            cur.execute(
                "SELECT variant_id, qty FROM sale_items WHERE sale_id = %s",
                (sale_id,),
            )
            sale_items = cur.fetchall()

            # Reverse the stock movement for each line (append-only ledger).
            for variant_id, qty in sale_items:
                cur.execute(
                    "INSERT INTO inventory (warehouse_id, variant_id, qty_on_hand) "
                    "VALUES (%s, %s, %s) "
                    "ON CONFLICT (warehouse_id, variant_id) "
                    "DO UPDATE SET qty_on_hand = inventory.qty_on_hand + EXCLUDED.qty_on_hand",
                    (warehouse_id, variant_id, qty),
                )
                cur.execute(
                    "INSERT INTO inventory_movements (warehouse_id, variant_id, "
                    "movement_type, qty, doc_type, doc_id, document_number, note) "
                    "VALUES (%s, %s, 'sale_return', %s, 'sale', %s, %s, %s)",
                    (warehouse_id, variant_id, qty, sale_id, sale_number,
                     "Sale cancelled: {}".format(reason or "no reason given")),
                )

            cur.execute(
                "UPDATE sales SET status = 'cancelled' WHERE id = %s", (sale_id,))
            conn.commit()
        _log("cancelled sale {} (id={})".format(sale_number, sale_id))
        return _detail(conn, sale_id)
    except _ValidationError as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        return fail(str(exc))
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("FAILED cancel: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))


def _update(conn, args, data):
    action = _clean_str(data.get("action"))
    if action == "cancel":
        return _cancel(conn, args, data)
    return fail(
        "Unsupported action: {}. Only 'cancel' is supported.".format(action))


def main(args, ctx=None):
    if not ctx or not hasattr(ctx, "POSTGRESQL"):
        return fail("Database not configured")
    if not isinstance(args, dict):
        return fail("args must be a JSON object")

    method = request_method(args)
    data = request_data(args)
    conn = ctx.POSTGRESQL

    try:
        if method == "GET":
            sale_id = _resolve_sale_id(args, data)
            if sale_id:
                return _detail(conn, sale_id)
            return _list(conn, data)
        if method == "POST":
            return _create(conn, data)
        if method == "PUT":
            return _update(conn, args, data)
        return fail("Method not allowed: {}".format(method))
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("UNHANDLED: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))