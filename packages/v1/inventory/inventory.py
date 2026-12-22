"""
v1/inventory — Inventory levels and stock operations API.

Public action. One endpoint, branched on __ow_method:

  GET   /api/my/v1/inventory   current stock levels (filters, availability, low stock)
  POST  /api/my/v1/inventory   stock operation: entry | exit | adjustment | transfer

GET query parameters:
  warehouse_id    filter by warehouse
  product_id      filter by product (all of its variants)
  variant_id      filter by variant; the response also carries cross-warehouse `totals`
  q               search product name / SKU
  low_stock       true -> only rows at or below their reorder point
  include_zero    false -> hide rows with qty_on_hand = 0        (default true)
  sort            product | sku | qty | available | warehouse | updated   (default product)
  order           asc | desc                                     (default asc)
  page            1-based page number                            (default 1)
  per_page        page size, 1..100                              (default 20)

POST body (stock operation):
  operation         entry | exit | adjustment | transfer          (required)
  variant_id        variant to move                               (required)
  warehouse_id      source warehouse                              (required; transfer = source)
  to_warehouse_id   destination warehouse                         (transfer only)
  qty               entry/exit/transfer: > 0.  adjustment: signed, != 0
  movement_type     optional; validated per operation (see below)
  reason            adjustment only: damage | theft | count_correction | sample | other
  note              optional free-text note (max 2000 chars)
  user_id           optional responsible user (validated against users)
  doc_type          optional reference document type
  doc_id            optional reference document id
  document_number   optional reference document number

movement_type per operation (default in parentheses):
  entry       purchase | sale_return | count            (count)
  exit        damage | count                            (damage)
  adjustment  adjustment                               (fixed)
  transfer    transfer                                 (fixed)

Concurrency and consistency:
  Every operation runs in ONE PostgreSQL transaction. Inventory rows are locked
  with SELECT ... FOR UPDATE in a deterministic (warehouse_id, variant_id) order
  — the same deadlock-free strategy v1/sales uses at checkout — so simultaneous
  sales and stock operations can never produce inconsistent levels. The
  inventory.qty_on_hand update and the append-only inventory_movements insert are
  committed atomically; a failure anywhere leaves no partial movement.

  Historical movements are never modified: inventory_movements is append-only and
  the trg_movements_immutable trigger rejects any UPDATE or DELETE at the database
  level. This action only ever INSERTs movements.

  A stock correction (operation=adjustment) additionally writes a
  stock_adjustments record — document number ADJ-<year>-NNNNN, a constrained
  reason and the responsible user — so corrections carry a first-class, queryable
  audit trail alongside the immutable ledger movement.

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json
import re
from decimal import Decimal, InvalidOperation


RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

OPERATIONS = ("entry", "exit", "adjustment", "transfer")

ENTRY_TYPES = ("purchase", "sale_return", "count")
EXIT_TYPES = ("damage", "count")
ADJUSTMENT_REASONS = ("damage", "theft", "count_correction", "sample", "other")

MOVEMENT_DOC_TYPES = ("sale", "return", "quote", "po", "receipt", "adjustment", "transfer")

SORT_COLUMNS = {
    "product": "p.name",
    "sku": "v.sku",
    "qty": "i.qty_on_hand",
    "available": "(i.qty_on_hand - i.qty_reserved)",
    "warehouse": "w.name",
    "updated": "i.updated_at",
}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Quantities are stored as NUMERIC(12,3); mirror that scale in responses.
_QTY = Decimal("0.001")


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/inventory] {}".format(message), flush=True)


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


def _to_bool(value, default=False):
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    s = str(value).strip().lower()
    if s in ("true", "1", "yes", "on"):
        return True
    if s in ("false", "0", "no", "off"):
        return False
    return default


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


# ---------------------------------------------------------------------------
# resolvers
# ---------------------------------------------------------------------------

def _resolve_variant(cur, variant_id):
    cur.execute(
        "SELECT v.id, v.sku, v.product_id, v.cost_price, v.reorder_point, "
        "v.deleted_at, p.name, p.deleted_at "
        "FROM product_variants v JOIN products p ON p.id = v.product_id "
        "WHERE v.id = %s",
        (variant_id,),
    )
    row = cur.fetchone()
    if not row:
        raise _ValidationError("variant not found: {}".format(variant_id))
    if row[5] is not None or row[7] is not None:
        raise _ValidationError("variant is archived: {}".format(variant_id))
    return {
        "id": row[0],
        "sku": row[1],
        "product_id": row[2],
        "product_name": row[6],
        "cost_price": row[3],
        "reorder_point": row[4],
    }


def _resolve_warehouse(cur, warehouse_id, label="warehouse_id"):
    if not warehouse_id:
        raise _ValidationError("{} is required".format(label))
    cur.execute(
        "SELECT id, code, name FROM warehouses WHERE id = %s AND is_active = TRUE",
        (warehouse_id,),
    )
    row = cur.fetchone()
    if not row:
        raise _ValidationError("warehouse not found or inactive: {}".format(warehouse_id))
    return {"id": row[0], "code": row[1], "name": row[2]}


def _resolve_user(cur, user_id):
    if not user_id:
        return None
    cur.execute("SELECT id, full_name FROM users WHERE id = %s", (user_id,))
    row = cur.fetchone()
    if not row:
        raise _ValidationError("user not found: {}".format(user_id))
    return {"id": row[0], "full_name": row[1]}


# ---------------------------------------------------------------------------
# inventory helpers (locking + append-only ledger)
# ---------------------------------------------------------------------------

def _lock_inventory_row(cur, warehouse_id, variant_id):
    """Ensure the inventory row exists, lock it, return (qty_on_hand, qty_reserved).

    The row is created with qty 0 when missing (INSERT ... DO NOTHING is
    race-safe), then locked with FOR UPDATE. Callers must already hold the
    transaction; lock acquisition order is controlled by the caller so that
    concurrent operations cannot deadlock.
    """
    cur.execute(
        "INSERT INTO inventory (warehouse_id, variant_id, qty_on_hand) "
        "VALUES (%s, %s, 0) ON CONFLICT (warehouse_id, variant_id) DO NOTHING",
        (warehouse_id, variant_id),
    )
    cur.execute(
        "SELECT qty_on_hand, qty_reserved FROM inventory "
        "WHERE warehouse_id = %s AND variant_id = %s FOR UPDATE",
        (warehouse_id, variant_id),
    )
    row = cur.fetchone()
    return row[0], row[1]


def _append_movement(cur, warehouse_id, variant_id, movement_type, qty,
                     doc_type, doc_id, document_number, unit_cost, user_id, note):
    """Append one immutable ledger movement. Never updates or deletes."""
    cur.execute(
        "INSERT INTO inventory_movements (warehouse_id, variant_id, movement_type, "
        "qty, doc_type, doc_id, document_number, unit_cost, user_id, note) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
        "RETURNING id, created_at",
        (warehouse_id, variant_id, movement_type, qty, doc_type, doc_id,
         document_number, unit_cost, user_id, note),
    )
    row = cur.fetchone()
    return {
        "id": row[0],
        "created_at": _dt(row[1]),
        "warehouse_id": warehouse_id,
        "movement_type": movement_type,
        "qty": _num(qty),
    }


def _next_adjustment_number(cur, year):
    """Atomically allocate the next ADJ-<year>-NNNNN number (collision-safe)."""
    cur.execute(
        "INSERT INTO document_sequences (doc_type, seq_year, last_number) "
        "VALUES ('adjustment', %s, 1) "
        "ON CONFLICT (doc_type, seq_year) "
        "DO UPDATE SET last_number = document_sequences.last_number + 1 "
        "RETURNING last_number",
        (year,),
    )
    n = cur.fetchone()[0]
    number = "ADJ-{}-{:05d}".format(year, n)
    for _ in range(1000):
        cur.execute("SELECT 1 FROM stock_adjustments WHERE number = %s", (number,))
        if not cur.fetchone():
            return number
        cur.execute(
            "UPDATE document_sequences SET last_number = last_number + 1 "
            "WHERE doc_type = 'adjustment' AND seq_year = %s RETURNING last_number",
            (year,),
        )
        n = cur.fetchone()[0]
        number = "ADJ-{}-{:05d}".format(year, n)
    raise _ValidationError("unable to allocate an adjustment number")


# ---------------------------------------------------------------------------
# GET — current stock levels
# ---------------------------------------------------------------------------

_LIST_SELECT = (
    "SELECT i.warehouse_id, w.code, w.name, "
    "i.variant_id, v.sku, v.reorder_point, "
    "i.qty_on_hand, i.qty_reserved, "
    "(i.qty_on_hand - i.qty_reserved) AS available, "
    "p.id AS product_id, p.name AS product_name, "
    "u.code AS uom_code, u.name AS uom_name, "
    "i.updated_at "
    "FROM inventory i "
    "JOIN warehouses w ON w.id = i.warehouse_id "
    "JOIN product_variants v ON v.id = i.variant_id "
    "JOIN products p ON p.id = v.product_id "
    "LEFT JOIN units_of_measure u ON u.id = v.uom_id"
)


def _list_item(r):
    return {
        "warehouse_id": r[0],
        "warehouse": {"code": r[1], "name": r[2]},
        "variant_id": r[3],
        "sku": r[4],
        "reorder_point": _num(r[5]),
        "qty_on_hand": _num(r[6]),
        "qty_reserved": _num(r[7]),
        "available": _num(r[8]),
        "is_low_stock": r[6] <= r[5],
        "product_id": r[9],
        "product_name": r[10],
        "unit": {"code": r[11], "name": r[12]} if r[11] else None,
        "updated_at": _dt(r[13]),
    }


def _list(conn, data):
    warehouse_id = _to_int(data.get("warehouse_id"))
    product_id = _to_int(data.get("product_id"))
    variant_id = _to_int(data.get("variant_id"))
    q = _clean_str(data.get("q"))
    low_stock = _to_bool(data.get("low_stock"))
    include_zero = _to_bool(data.get("include_zero"), default=True)
    sort = _clean_str(data.get("sort")) or "product"
    order = (_clean_str(data.get("order")) or "asc").lower()
    page = _to_int(data.get("page")) or 1
    per_page = _to_int(data.get("per_page")) or 20
    page = max(1, page)
    per_page = max(1, min(100, per_page))

    if sort not in SORT_COLUMNS:
        sort = "product"
    if order not in ("asc", "desc"):
        order = "asc"

    where = []
    params = []
    if warehouse_id:
        where.append("i.warehouse_id = %s")
        params.append(warehouse_id)
    if product_id:
        where.append("v.product_id = %s")
        params.append(product_id)
    if variant_id:
        where.append("i.variant_id = %s")
        params.append(variant_id)
    if q:
        where.append("(p.name ILIKE %s OR v.sku ILIKE %s)")
        like = "%{}%".format(q)
        params.extend([like, like])
    if low_stock:
        where.append("i.qty_on_hand <= v.reorder_point")
    if not include_zero:
        where.append("i.qty_on_hand > 0")

    where_sql = (" WHERE " + " AND ".join(where)) if where else ""
    order_col = SORT_COLUMNS[sort]
    order_dir = "ASC" if order == "asc" else "DESC"

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM inventory i "
                "JOIN product_variants v ON v.id = i.variant_id "
                "JOIN products p ON p.id = v.product_id "
                "JOIN warehouses w ON w.id = i.warehouse_id" + where_sql,
                tuple(params),
            )
            total = cur.fetchone()[0]

            cur.execute(
                _LIST_SELECT + where_sql +
                " ORDER BY {} {}, i.warehouse_id ASC, i.variant_id ASC LIMIT %s OFFSET %s".format(
                    order_col, order_dir),
                tuple(params) + (per_page, (page - 1) * per_page),
            )
            items = [_list_item(r) for r in cur.fetchall()]

            # Global low-stock / out-of-stock alert counters (unfiltered).
            cur.execute(
                "SELECT "
                "COUNT(*) FILTER (WHERE i.qty_on_hand <= v.reorder_point) AS low_stock_count, "
                "COUNT(*) FILTER (WHERE i.qty_on_hand = 0) AS out_of_stock_count "
                "FROM inventory i JOIN product_variants v ON v.id = i.variant_id"
            )
            summary_row = cur.fetchone()

            # Active warehouse registry (for filter dropdowns and transfers).
            cur.execute(
                "SELECT id, code, name, is_default FROM warehouses "
                "WHERE is_active = TRUE ORDER BY code"
            )
            warehouse_rows = cur.fetchall()

            result = {
                "items": items,
                "total": total,
                "page": page,
                "per_page": per_page,
                "total_pages": (total + per_page - 1) // per_page if per_page else 0,
                "summary": {
                    "low_stock_count": summary_row[0],
                    "out_of_stock_count": summary_row[1],
                },
                "warehouses": [
                    {"id": w[0], "code": w[1], "name": w[2], "is_default": bool(w[3])}
                    for w in warehouse_rows
                ],
            }

            # Per-variant availability across all warehouses (product availability).
            if variant_id:
                cur.execute(
                    "SELECT COALESCE(SUM(qty_on_hand), 0), "
                    "COALESCE(SUM(qty_reserved), 0), COUNT(*) "
                    "FROM inventory WHERE variant_id = %s",
                    (variant_id,),
                )
                t = cur.fetchone()
                result["totals"] = {
                    "variant_id": variant_id,
                    "on_hand": _num(t[0]),
                    "reserved": _num(t[1]),
                    "available": _num(t[0] - t[1]),
                    "warehouses": t[2],
                }
        return ok(result)
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("FAILED list: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))


# ---------------------------------------------------------------------------
# POST — stock operations
# ---------------------------------------------------------------------------

def _do_entry(cur, data, variant, qty, note, user, doc_type, doc_id, document_number):
    warehouse = _resolve_warehouse(cur, _to_int(data.get("warehouse_id")))
    movement_type = (_clean_str(data.get("movement_type")) or "count").lower()
    if movement_type not in ENTRY_TYPES:
        raise _ValidationError(
            "movement_type for entry must be one of {}".format(", ".join(ENTRY_TYPES)))
    if qty <= 0:
        raise _ValidationError("qty for entry must be greater than 0")

    before, _reserved = _lock_inventory_row(cur, warehouse["id"], variant["id"])
    after = before + qty
    cur.execute(
        "UPDATE inventory SET qty_on_hand = qty_on_hand + %s, updated_at = now() "
        "WHERE warehouse_id = %s AND variant_id = %s",
        (qty, warehouse["id"], variant["id"]),
    )
    movement = _append_movement(
        cur, warehouse["id"], variant["id"], movement_type, qty,
        doc_type, doc_id, document_number, variant["cost_price"],
        user["id"] if user else None, note or "Manual stock entry",
    )
    return {
        "operation": "entry",
        "variant_id": variant["id"],
        "product_name": variant["product_name"],
        "sku": variant["sku"],
        "warehouse": warehouse,
        "qty": _num(qty),
        "qty_before": _num(before),
        "qty_after": _num(after),
        "movements": [movement],
    }


def _do_exit(cur, data, variant, qty, note, user, doc_type, doc_id, document_number):
    warehouse = _resolve_warehouse(cur, _to_int(data.get("warehouse_id")))
    movement_type = (_clean_str(data.get("movement_type")) or "damage").lower()
    if movement_type not in EXIT_TYPES:
        raise _ValidationError(
            "movement_type for exit must be one of {}".format(", ".join(EXIT_TYPES)))
    if qty <= 0:
        raise _ValidationError("qty for exit must be greater than 0")

    before, _reserved = _lock_inventory_row(cur, warehouse["id"], variant["id"])
    if before < qty:
        raise _ValidationError(
            "insufficient stock for variant {}: available {}, requested {}".format(
                variant["id"], before, qty))
    after = before - qty
    cur.execute(
        "UPDATE inventory SET qty_on_hand = qty_on_hand - %s, updated_at = now() "
        "WHERE warehouse_id = %s AND variant_id = %s",
        (qty, warehouse["id"], variant["id"]),
    )
    movement = _append_movement(
        cur, warehouse["id"], variant["id"], movement_type, -qty,
        doc_type, doc_id, document_number, variant["cost_price"],
        user["id"] if user else None, note or "Manual stock exit",
    )
    return {
        "operation": "exit",
        "variant_id": variant["id"],
        "product_name": variant["product_name"],
        "sku": variant["sku"],
        "warehouse": warehouse,
        "qty": _num(qty),
        "qty_before": _num(before),
        "qty_after": _num(after),
        "movements": [movement],
    }


def _do_adjustment(cur, data, variant, qty, note, user, doc_type, doc_id, document_number):
    warehouse = _resolve_warehouse(cur, _to_int(data.get("warehouse_id")))
    reason = (_clean_str(data.get("reason")) or "").lower()
    if reason not in ADJUSTMENT_REASONS:
        raise _ValidationError(
            "reason is required and must be one of {}".format(", ".join(ADJUSTMENT_REASONS)))
    if qty == 0:
        raise _ValidationError("qty for adjustment cannot be 0")

    before, _reserved = _lock_inventory_row(cur, warehouse["id"], variant["id"])
    after = before + qty
    if after < 0:
        raise _ValidationError(
            "adjustment would make stock negative for variant {}: on_hand {}, change {}, result {}".format(
                variant["id"], before, qty, after))

    # 1) Correction document — recorded reason + responsible user.
    cur.execute("SELECT now()")
    now = cur.fetchone()[0]
    adj_number = _next_adjustment_number(cur, now.year)
    cur.execute(
        "INSERT INTO stock_adjustments (number, warehouse_id, variant_id, qty_change, "
        "reason, status, user_id, note, posted_at) "
        "VALUES (%s, %s, %s, %s, %s, 'posted', %s, %s, %s) RETURNING id",
        (adj_number, warehouse["id"], variant["id"], qty, reason,
         user["id"] if user else None, note, now),
    )
    adjustment_id = cur.fetchone()[0]

    # 2) Update stock.
    cur.execute(
        "UPDATE inventory SET qty_on_hand = qty_on_hand + %s, updated_at = now() "
        "WHERE warehouse_id = %s AND variant_id = %s",
        (qty, warehouse["id"], variant["id"]),
    )

    # 3) Append-only ledger movement referencing the correction document.
    movement_note = "Adjustment {} ({})".format(adj_number, reason)
    if note:
        movement_note += " - {}".format(note)
    movement = _append_movement(
        cur, warehouse["id"], variant["id"], "adjustment", qty,
        "adjustment", adjustment_id, adj_number, variant["cost_price"],
        user["id"] if user else None, movement_note,
    )
    return {
        "operation": "adjustment",
        "variant_id": variant["id"],
        "product_name": variant["product_name"],
        "sku": variant["sku"],
        "warehouse": warehouse,
        "qty": _num(qty),
        "qty_before": _num(before),
        "qty_after": _num(after),
        "adjustment": {
            "id": adjustment_id,
            "number": adj_number,
            "reason": reason,
            "user": user,
            "note": note,
            "posted_at": _dt(now),
        },
        "movements": [movement],
    }


def _do_transfer(cur, data, variant, qty, note, user, doc_type, doc_id, document_number):
    from_id = _to_int(data.get("warehouse_id"))
    to_id = _to_int(data.get("to_warehouse_id"))
    if not to_id:
        raise _ValidationError("to_warehouse_id is required for transfer")
    if from_id == to_id:
        raise _ValidationError("transfer source and destination warehouses must differ")
    if qty <= 0:
        raise _ValidationError("qty for transfer must be greater than 0")

    src = _resolve_warehouse(cur, from_id, "warehouse_id")
    dst = _resolve_warehouse(cur, to_id, "to_warehouse_id")

    # Lock both rows in deterministic (warehouse_id, variant_id) order so that
    # concurrent transfers/sales cannot deadlock.
    pairs = sorted([(src["id"], variant["id"]), (dst["id"], variant["id"])])
    locked = {}
    for wh, vid in pairs:
        locked[wh] = _lock_inventory_row(cur, wh, vid)

    src_on_hand = locked[src["id"]][0]
    dst_on_hand = locked[dst["id"]][0]
    if src_on_hand < qty:
        raise _ValidationError(
            "insufficient stock in source warehouse for variant {}: available {}, requested {}".format(
                variant["id"], src_on_hand, qty))

    # Source leg: decrease.
    cur.execute(
        "UPDATE inventory SET qty_on_hand = qty_on_hand - %s, updated_at = now() "
        "WHERE warehouse_id = %s AND variant_id = %s",
        (qty, src["id"], variant["id"]),
    )
    src_movement = _append_movement(
        cur, src["id"], variant["id"], "transfer", -qty,
        doc_type, doc_id, document_number, variant["cost_price"],
        user["id"] if user else None, note or "Transfer to {}".format(dst["code"]),
    )

    # Destination leg: increase.
    cur.execute(
        "UPDATE inventory SET qty_on_hand = qty_on_hand + %s, updated_at = now() "
        "WHERE warehouse_id = %s AND variant_id = %s",
        (qty, dst["id"], variant["id"]),
    )
    dst_movement = _append_movement(
        cur, dst["id"], variant["id"], "transfer", qty,
        doc_type, doc_id, document_number, variant["cost_price"],
        user["id"] if user else None, note or "Transfer from {}".format(src["code"]),
    )

    return {
        "operation": "transfer",
        "variant_id": variant["id"],
        "product_name": variant["product_name"],
        "sku": variant["sku"],
        "qty": _num(qty),
        "from": {
            "warehouse": src,
            "qty_before": _num(src_on_hand),
            "qty_after": _num(src_on_hand - qty),
        },
        "to": {
            "warehouse": dst,
            "qty_before": _num(dst_on_hand),
            "qty_after": _num(dst_on_hand + qty),
        },
        "movements": [src_movement, dst_movement],
    }


def _operation(conn, data):
    operation = (_clean_str(data.get("operation")) or "").lower()
    if operation not in OPERATIONS:
        return fail("operation must be one of {}".format(", ".join(OPERATIONS)))

    variant_id = _to_int(data.get("variant_id"))
    if not variant_id:
        return fail("variant_id is required")
    qty = _to_decimal(data.get("qty"))
    if qty is None:
        return fail("qty is required and must be a number")
    qty = qty.quantize(_QTY)
    note = _clean_str(data.get("note"))
    if note is not None and len(note) > 2000:
        return fail("note is too long (max 2000)")
    user_id = _to_int(data.get("user_id"))
    doc_type = _clean_str(data.get("doc_type"))
    if doc_type is not None and doc_type not in MOVEMENT_DOC_TYPES:
        return fail("doc_type must be one of {}".format(", ".join(MOVEMENT_DOC_TYPES)))
    doc_id = _to_int(data.get("doc_id"))
    document_number = _clean_str(data.get("document_number"))
    if document_number is not None and len(document_number) > 64:
        return fail("document_number is too long (max 64)")

    try:
        with conn.cursor() as cur:
            variant = _resolve_variant(cur, variant_id)
            user = _resolve_user(cur, user_id)
            if operation == "entry":
                result = _do_entry(cur, data, variant, qty, note, user,
                                   doc_type, doc_id, document_number)
            elif operation == "exit":
                result = _do_exit(cur, data, variant, qty, note, user,
                                  doc_type, doc_id, document_number)
            elif operation == "adjustment":
                result = _do_adjustment(cur, data, variant, qty, note, user,
                                        doc_type, doc_id, document_number)
            else:
                result = _do_transfer(cur, data, variant, qty, note, user,
                                      doc_type, doc_id, document_number)
        conn.commit()
        _log("operation={} variant={} qty={} ok".format(operation, variant_id, qty))
        return ok(result)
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
        _log("FAILED operation={}: {}: {}".format(operation, type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))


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
            return _list(conn, data)
        if method == "POST":
            return _operation(conn, data)
        return fail("Method not allowed: {}".format(method))
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("UNHANDLED: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))