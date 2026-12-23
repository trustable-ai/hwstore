"""v1/purchase-orders — supplier purchase orders (Step 16).

Endpoints (all under /api/my/v1/purchase-orders):

  GET    list      q, supplier_id, status, warehouse_id, date_from, date_to,
                   sort, order, page, per_page
  GET    detail    /purchase-orders/<id> (or body/query id)
  POST   create    {supplier_id, items[], warehouse_id?, expected_date?,
                   note?, tax_rate?, created_by?}
  PUT    update    {id, action?, ...}
                   action "send"    draft -> ordered (idempotent when ordered)
                   action "cancel"  draft/ordered -> cancelled
                   (default)        draft: replace items / expected_date /
                                    note / tax_rate;
                                    ordered|partial: expected_date + note only

Status vocabulary (DB values): draft (Draft), ordered (Sent),
partial (Partially received), received (Received), cancelled (Cancelled).

Money math mirrors setup/database seeding and v1/sales:
  line_total     = round_cents(qty * unit_cost * (1 - discount_pct / 100))
  subtotal       = sum(line_total)
  discount_total = sum(round_cents(gross - line_total))
  tax_total      = round_cents(subtotal * tax_rate / 100)   (order-level VAT)
  total          = subtotal + tax_total
Every amount is recomputed server-side; client-supplied totals are ignored.

Goods receiving lives in v1/goods-receiving; it updates purchase_order_items
.qty_received and drives this table's status (partial / received).
"""

import json
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

PO_STATUSES = ("draft", "ordered", "partial", "received", "cancelled")
CANCELABLE_STATUSES = ("draft", "ordered")
FULL_EDIT_STATUSES = ("draft",)

SORT_COLUMNS = {
    "ordered": "po.ordered_at",
    "expected": "po.expected_date",
    "number": "po.number",
    "total": "po.total",
    "status": "po.status",
}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Money is quantized to cents, matching the seed helpers in setup/database.
_CENTS = Decimal("0.01")
# Unit costs use four decimals, matching product_variants.cost_price.
_COST = Decimal("0.0001")
# Quantities use three decimals, matching the inventory domain.
_QTY = Decimal("0.001")


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/purchase-orders] {}".format(message), flush=True)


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
    """TIMESTAMPTZ/DATE -> ISO-8601 string for JSON."""
    if value is None:
        return None
    return value.isoformat()


def _resolve_po_id(args, data):
    """Resolve the purchase order id from body/query first, then the URL path."""
    for key in ("id", "purchase_order_id", "po_id"):
        value = data.get(key)
        if value not in (None, ""):
            return _to_int(value)
    raw_path = str(args.get("__ow_path") or args.get("path") or "").strip("/")
    if not raw_path:
        return None
    parts = [part for part in raw_path.split("/") if part]
    if not parts:
        return None
    if "purchase-orders" in parts:
        index = parts.index("purchase-orders")
        if index + 1 < len(parts):
            return _to_int(parts[index + 1])
    return _to_int(parts[-1])


def _resolve_warehouse(cur, warehouse_id):
    if warehouse_id:
        cur.execute(
            "SELECT id, code, name FROM warehouses "
            "WHERE id = %s AND is_active = TRUE",
            (warehouse_id,),
        )
        row = cur.fetchone()
        if not row:
            raise _ValidationError(
                "warehouse not found or inactive: {}".format(warehouse_id))
        return {"id": row[0], "code": row[1], "name": row[2]}
    cur.execute(
        "SELECT id, code, name FROM warehouses "
        "WHERE is_active = TRUE ORDER BY is_default DESC, id ASC LIMIT 1",
    )
    row = cur.fetchone()
    if not row:
        raise _ValidationError("no active warehouse is available")
    return {"id": row[0], "code": row[1], "name": row[2]}


def _resolve_supplier(cur, supplier_id):
    if not supplier_id:
        raise _ValidationError("supplier_id is required")
    cur.execute(
        "SELECT id, code, name FROM suppliers "
        "WHERE id = %s AND is_active = TRUE AND deleted_at IS NULL",
        (supplier_id,),
    )
    row = cur.fetchone()
    if not row:
        raise _ValidationError(
            "supplier not found or inactive: {}".format(supplier_id))
    return {"id": row[0], "code": row[1], "name": row[2]}


def _resolve_user(cur, user_id):
    if not user_id:
        return None
    cur.execute("SELECT id, full_name FROM users WHERE id = %s", (user_id,))
    row = cur.fetchone()
    if not row:
        raise _ValidationError("user not found: {}".format(user_id))
    return {"id": row[0], "full_name": row[1]}


def _resolve_variants(cur, variant_ids):
    """Batch-load and return {variant_id: row} for the given ids."""
    if not variant_ids:
        return {}
    cur.execute(
        "SELECT v.id, v.sku, v.cost_price, v.is_active, v.deleted_at, "
        "v.uom_id, p.name, p.is_active, p.deleted_at, u.code, u.name "
        "FROM product_variants v "
        "JOIN products p ON p.id = v.product_id "
        "JOIN units_of_measure u ON u.id = v.uom_id "
        "WHERE v.id = ANY(%s)",
        (list(variant_ids),),
    )
    result = {}
    for row in cur.fetchall():
        result[row[0]] = {
            "variant_id": row[0],
            "sku": row[1],
            "cost_price": row[2],
            "variant_is_active": row[3],
            "variant_deleted_at": row[4],
            "product_name": row[6],
            "product_is_active": row[7],
            "product_deleted_at": row[8],
            "uom_code": row[9],
            "uom_name": row[10],
        }
    return result


def _line_totals(qty, unit_cost, discount_pct):
    """Recompute one purchase line server-side.

    Mirrors the seed math: line_total is net of the line discount and before
    order-level VAT; the discount amount is tracked separately so the order
    can report discount_total. Returns (line_total, discount_amount).
    """
    gross = qty * unit_cost
    line_total = (gross * (Decimal(1) - discount_pct / Decimal(100))).quantize(_CENTS)
    discount_amount = (gross * discount_pct / Decimal(100)).quantize(_CENTS)
    return line_total, discount_amount


def _parse_items(cur, items_raw):
    """Validate + price every purchase line. Raises _ValidationError."""
    if not isinstance(items_raw, list) or not items_raw:
        raise _ValidationError("items must be a non-empty list")
    if len(items_raw) > 200:
        raise _ValidationError("items cannot exceed 200 lines")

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
    seen = set()
    for item in items_raw:
        vid = _to_int(item.get("variant_id"))
        variant = variants_map.get(vid)
        if not variant:
            raise _ValidationError("product variant not found: {}".format(vid))
        if variant["variant_deleted_at"] is not None or not variant["variant_is_active"]:
            raise _ValidationError(
                "product variant is not available: {}".format(variant["sku"]))
        if variant["product_deleted_at"] is not None or not variant["product_is_active"]:
            raise _ValidationError(
                "product is not available: {}".format(variant["product_name"]))
        if vid in seen:
            raise _ValidationError(
                "duplicate variant in items: {}".format(variant["sku"]))
        seen.add(vid)

        qty = _to_decimal(item.get("qty"))
        if qty is None:
            raise _ValidationError("each item requires a numeric qty")
        qty = qty.quantize(_QTY)
        if qty <= 0:
            raise _ValidationError("qty must be greater than 0")
        if qty > Decimal("999999.999"):
            raise _ValidationError("qty is too large")

        raw_cost = item.get("unit_cost")
        if raw_cost is None or raw_cost == "":
            unit_cost = variant["cost_price"]
        else:
            unit_cost = _to_decimal(raw_cost)
            if unit_cost is None:
                raise _ValidationError("unit_cost must be a number")
            if unit_cost < 0:
                raise _ValidationError("unit_cost must be >= 0")
            unit_cost = unit_cost.quantize(_COST)

        raw_discount = item.get("discount_pct")
        if raw_discount is None or raw_discount == "":
            discount_pct = Decimal(0)
        else:
            discount_pct = _to_decimal(raw_discount)
            if discount_pct is None:
                raise _ValidationError("discount_pct must be a number")
            if discount_pct < 0 or discount_pct > 100:
                raise _ValidationError("discount_pct must be between 0 and 100")

        line_total, discount_amount = _line_totals(qty, unit_cost, discount_pct)

        lines.append({
            "variant_id": vid,
            "product_name": variant["product_name"],
            "sku": variant["sku"],
            "qty": qty,
            "unit_cost": unit_cost,
            "discount_pct": discount_pct,
            "line_total": line_total,
            "discount_amount": discount_amount,
            "uom_code": variant["uom_code"],
            "uom_name": variant["uom_name"],
        })

    if not lines:
        raise _ValidationError("items must be a non-empty list")
    return lines


def _compute_totals(lines, tax_rate):
    """Order-level aggregation. Returns (subtotal, discount_total, tax_total, total)."""
    subtotal = Decimal(0)
    discount_total = Decimal(0)
    for line in lines:
        subtotal += line["line_total"]
        discount_total += line["discount_amount"]
    tax_total = (subtotal * tax_rate / Decimal(100)).quantize(_CENTS)
    total = subtotal + tax_total
    return subtotal, discount_total, tax_total, total


def _next_po_number(cur, year):
    """Atomically allocate the next PO-<year>-NNNNN number (collision-safe)."""
    cur.execute(
        "INSERT INTO document_sequences (doc_type, seq_year, last_number) "
        "VALUES ('po', %s, 1) "
        "ON CONFLICT (doc_type, seq_year) "
        "DO UPDATE SET last_number = document_sequences.last_number + 1 "
        "RETURNING last_number",
        (year,),
    )
    n = cur.fetchone()[0]
    number = "PO-{}-{:05d}".format(year, n)
    # Defensive: skip any number already present (e.g. legacy seeded rows).
    for _ in range(1000):
        cur.execute("SELECT 1 FROM purchase_orders WHERE number = %s", (number,))
        if not cur.fetchone():
            return number
        cur.execute(
            "UPDATE document_sequences SET last_number = last_number + 1 "
            "WHERE doc_type = 'po' AND seq_year = %s RETURNING last_number",
            (year,),
        )
        n = cur.fetchone()[0]
        number = "PO-{}-{:05d}".format(year, n)
    raise _ValidationError("unable to allocate a purchase order number")


def _parse_expected_date(data):
    expected_date = _clean_str(data.get("expected_date"))
    if expected_date is None:
        return None
    if not DATE_RE.match(expected_date):
        raise _ValidationError("expected_date must be YYYY-MM-DD")
    try:
        datetime.strptime(expected_date, "%Y-%m-%d")
    except ValueError:
        raise _ValidationError("expected_date must be a real calendar date")
    return expected_date


def _parse_tax_rate(data, default=Decimal("22.00")):
    raw = data.get("tax_rate")
    if raw is None or raw == "":
        return default
    tax_rate = _to_decimal(raw)
    if tax_rate is None:
        raise _ValidationError("tax_rate must be a number")
    if tax_rate < 0 or tax_rate > 100:
        raise _ValidationError("tax_rate must be between 0 and 100")
    return tax_rate


def _detail(conn, po_id):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT po.id, po.number, po.status, po.ordered_at, po.expected_date, "
            "po.subtotal, po.discount_total, po.tax_rate, po.tax_total, po.total, "
            "po.note, po.created_by, po.created_at, po.updated_at, "
            "po.supplier_id, po.warehouse_id "
            "FROM purchase_orders po WHERE po.id = %s",
            (po_id,),
        )
        row = cur.fetchone()
        if not row:
            try:
                conn.commit()
            except Exception:
                pass
            return fail("purchase order not found: {}".format(po_id))

        cur.execute(
            "SELECT id, code, name FROM suppliers WHERE id = %s",
            (row[14],),
        )
        srow = cur.fetchone()
        supplier = {"id": srow[0], "code": srow[1], "name": srow[2]} if srow else None

        cur.execute(
            "SELECT id, code, name FROM warehouses WHERE id = %s",
            (row[15],),
        )
        wrow = cur.fetchone()
        warehouse = {"id": wrow[0], "code": wrow[1], "name": wrow[2]} if wrow else None

        created_by = None
        if row[11]:
            cur.execute(
                "SELECT id, full_name FROM users WHERE id = %s", (row[11],))
            urow = cur.fetchone()
            if urow:
                created_by = {"id": urow[0], "full_name": urow[1]}

        cur.execute(
            "SELECT i.id, i.variant_id, i.product_name, i.sku, i.qty_ordered, "
            "i.qty_received, i.unit_cost, i.discount_pct, i.line_total, "
            "u.code, u.name "
            "FROM purchase_order_items i "
            "JOIN product_variants v ON v.id = i.variant_id "
            "JOIN units_of_measure u ON u.id = v.uom_id "
            "WHERE i.po_id = %s ORDER BY i.id",
            (po_id,),
        )
        items = []
        for r in cur.fetchall():
            qty_ordered = r[4]
            qty_received = r[5]
            items.append({
                "id": r[0],
                "variant_id": r[1],
                "product_name": r[2],
                "sku": r[3],
                "qty_ordered": _num(qty_ordered),
                "qty_received": _num(qty_received),
                "qty_remaining": _num(qty_ordered - qty_received),
                "unit_cost": _num(r[6]),
                "discount_pct": _num(r[7]),
                "line_total": _num(r[8]),
                "unit": {"code": r[9], "name": r[10]},
            })

        cur.execute(
            "SELECT gr.id, gr.number, gr.status, gr.received_at, gr.note, "
            "(SELECT count(*) FROM goods_receipt_items gi WHERE gi.receipt_id = gr.id), "
            "COALESCE((SELECT SUM(gi.line_total) FROM goods_receipt_items gi "
            " WHERE gi.receipt_id = gr.id), 0) "
            "FROM goods_receipts gr WHERE gr.purchase_order_id = %s "
            "ORDER BY gr.id",
            (po_id,),
        )
        receipts = []
        for r in cur.fetchall():
            receipts.append({
                "id": r[0],
                "number": r[1],
                "status": r[2],
                "received_at": _dt(r[3]),
                "note": r[4],
                "item_count": r[5],
                "total": _num(r[6]),
            })

    try:
        conn.commit()
    except Exception:
        pass

    return ok({
        "id": row[0],
        "number": row[1],
        "status": row[2],
        "ordered_at": _dt(row[3]),
        "expected_date": _dt(row[4]),
        "subtotal": _num(row[5]),
        "discount_total": _num(row[6]),
        "tax_rate": _num(row[7]),
        "tax_total": _num(row[8]),
        "total": _num(row[9]),
        "note": row[10],
        "created_by": created_by,
        "supplier": supplier,
        "warehouse": warehouse,
        "items": items,
        "receipts": receipts,
        "created_at": _dt(row[12]),
        "updated_at": _dt(row[13]),
    })


def _list(conn, data):
    q = _clean_str(data.get("q"))
    status = _clean_str(data.get("status"))
    supplier_id = _to_int(data.get("supplier_id"))
    warehouse_id = _to_int(data.get("warehouse_id"))
    date_from = _clean_str(data.get("date_from"))
    date_to = _clean_str(data.get("date_to"))
    sort = _clean_str(data.get("sort")) or "ordered"
    order = (_clean_str(data.get("order")) or "desc").lower()

    if status and status not in PO_STATUSES:
        return fail("status must be one of {}".format(", ".join(PO_STATUSES)))
    if date_from and not DATE_RE.match(date_from):
        return fail("date_from must be YYYY-MM-DD")
    if date_to and not DATE_RE.match(date_to):
        return fail("date_to must be YYYY-MM-DD")
    if sort not in SORT_COLUMNS:
        return fail("sort must be one of {}".format(", ".join(sorted(SORT_COLUMNS))))
    if order not in ("asc", "desc"):
        return fail("order must be asc or desc")

    try:
        page = int(data.get("page") or 1)
        per_page = int(data.get("per_page") or 20)
    except (TypeError, ValueError):
        return fail("page and per_page must be integers")
    if page < 1:
        page = 1
    if per_page < 1 or per_page > 100:
        return fail("per_page must be between 1 and 100")

    where = []
    params = []
    if q:
        where.append(
            "(po.number ILIKE %s OR s.name ILIKE %s OR s.code ILIKE %s "
            "OR EXISTS (SELECT 1 FROM purchase_order_items i2 "
            "WHERE i2.po_id = po.id AND (i2.product_name ILIKE %s OR i2.sku ILIKE %s)))")
        like = "%{}%".format(q)
        params.extend([like, like, like, like, like])
    if supplier_id:
        where.append("po.supplier_id = %s")
        params.append(supplier_id)
    if status:
        where.append("po.status = %s")
        params.append(status)
    if warehouse_id:
        where.append("po.warehouse_id = %s")
        params.append(warehouse_id)
    if date_from:
        where.append("po.ordered_at::date >= %s::date")
        params.append(date_from)
    if date_to:
        where.append("po.ordered_at::date <= %s::date")
        params.append(date_to)

    where_sql = (" WHERE " + " AND ".join(where)) if where else ""
    order_col = SORT_COLUMNS[sort]
    order_dir = "ASC" if order == "asc" else "DESC"

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM purchase_orders po "
                "JOIN suppliers s ON s.id = po.supplier_id" + where_sql,
                tuple(params),
            )
            total = cur.fetchone()[0]

            offset = (page - 1) * per_page
            cur.execute(
                "SELECT po.id, po.number, po.status, po.ordered_at, "
                "po.expected_date, po.subtotal, po.discount_total, po.tax_rate, "
                "po.tax_total, po.total, po.note, po.created_at, "
                "s.id, s.code, s.name, w.id, w.code, w.name, "
                "agg.item_count, agg.qty_ordered_total, agg.qty_received_total, "
                "rc.receipts_count "
                "FROM purchase_orders po "
                "JOIN suppliers s ON s.id = po.supplier_id "
                "JOIN warehouses w ON w.id = po.warehouse_id "
                "LEFT JOIN LATERAL ( "
                "  SELECT count(*) AS item_count, "
                "         COALESCE(SUM(i.qty_ordered), 0) AS qty_ordered_total, "
                "         COALESCE(SUM(i.qty_received), 0) AS qty_received_total "
                "  FROM purchase_order_items i WHERE i.po_id = po.id "
                ") agg ON TRUE "
                "LEFT JOIN LATERAL ( "
                "  SELECT count(*) AS receipts_count FROM goods_receipts gr "
                "  WHERE gr.purchase_order_id = po.id "
                ") rc ON TRUE" + where_sql +
                " ORDER BY {} {}, po.id {} LIMIT %s OFFSET %s".format(
                    order_col, order_dir, order_dir),
                tuple(params) + (per_page, offset),
            )
            rows = cur.fetchall()
        try:
            conn.commit()
        except Exception:
            pass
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
        _log("FAILED list: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))

    items = []
    for r in rows:
        items.append({
            "id": r[0],
            "number": r[1],
            "status": r[2],
            "ordered_at": _dt(r[3]),
            "expected_date": _dt(r[4]),
            "subtotal": _num(r[5]),
            "discount_total": _num(r[6]),
            "tax_rate": _num(r[7]),
            "tax_total": _num(r[8]),
            "total": _num(r[9]),
            "note": r[10],
            "created_at": _dt(r[11]),
            "supplier": {"id": r[12], "code": r[13], "name": r[14]},
            "warehouse": {"id": r[15], "code": r[16], "name": r[17]},
            "item_count": r[18],
            "qty_ordered_total": _num(r[19]),
            "qty_received_total": _num(r[20]),
            "receipts_count": r[21],
        })

    total_pages = (total + per_page - 1) // per_page if per_page else 0
    return ok({
        "items": items,
        "total": total,
        "page": page,
        "per_page": per_page,
        "total_pages": total_pages,
    })


def _create(conn, data):
    supplier_id = _to_int(data.get("supplier_id"))
    warehouse_id = _to_int(data.get("warehouse_id"))
    items_raw = data.get("items")
    note = _clean_str(data.get("note"))
    created_by = _to_int(data.get("created_by"))
    if note is not None and len(note) > 2000:
        return fail("note is too long (max 2000)")

    try:
        expected_date = _parse_expected_date(data)
        tax_rate = _parse_tax_rate(data)
    except _ValidationError as exc:
        return fail(str(exc))

    try:
        with conn.cursor() as cur:
            supplier = _resolve_supplier(cur, supplier_id)
            warehouse = _resolve_warehouse(cur, warehouse_id)
            if created_by:
                _resolve_user(cur, created_by)
            lines = _parse_items(cur, items_raw)
            subtotal, discount_total, tax_total, total = _compute_totals(lines, tax_rate)

            cur.execute("SELECT now()")
            ordered_at = cur.fetchone()[0]
            po_number = _next_po_number(cur, ordered_at.year)

            cur.execute(
                "INSERT INTO purchase_orders (number, supplier_id, warehouse_id, "
                "status, ordered_at, expected_date, subtotal, discount_total, "
                "tax_rate, tax_total, total, created_by, note) "
                "VALUES (%s, %s, %s, 'draft', %s, %s, %s, %s, %s, %s, %s, %s, %s) "
                "RETURNING id",
                (po_number, supplier["id"], warehouse["id"], ordered_at,
                 expected_date, subtotal, discount_total, tax_rate, tax_total,
                 total, created_by, note),
            )
            po_id = cur.fetchone()[0]

            for line in lines:
                cur.execute(
                    "INSERT INTO purchase_order_items (po_id, variant_id, "
                    "product_name, sku, qty_ordered, qty_received, unit_cost, "
                    "discount_pct, line_total) "
                    "VALUES (%s, %s, %s, %s, %s, 0, %s, %s, %s)",
                    (po_id, line["variant_id"], line["product_name"],
                     line["sku"], line["qty"], line["unit_cost"],
                     line["discount_pct"], line["line_total"]),
                )

        conn.commit()
        _log("created purchase order {} (id={}, supplier={}, total={})".format(
            po_number, po_id, supplier["code"], total))
        return _detail(conn, po_id)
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


def _replace_items(cur, po_id, lines):
    """Replace every item of a draft order (drafts never have receipts)."""
    cur.execute("DELETE FROM purchase_order_items WHERE po_id = %s", (po_id,))
    for line in lines:
        cur.execute(
            "INSERT INTO purchase_order_items (po_id, variant_id, "
            "product_name, sku, qty_ordered, qty_received, unit_cost, "
            "discount_pct, line_total) "
            "VALUES (%s, %s, %s, %s, %s, 0, %s, %s, %s)",
            (po_id, line["variant_id"], line["product_name"], line["sku"],
             line["qty"], line["unit_cost"], line["discount_pct"],
             line["line_total"]),
        )


def _update(conn, args, data):
    po_id = _resolve_po_id(args, data)
    if not po_id:
        return fail("purchase order id is required")
    action = (_clean_str(data.get("action")) or "update").lower()

    if action == "send":
        return _send(conn, po_id)
    if action == "cancel":
        return _cancel(conn, po_id, data)
    if action != "update":
        return fail(
            "Unsupported action: {}. Supported actions: update, send, cancel."
            .format(action))

    note = _clean_str(data.get("note"))
    if note is not None and len(note) > 2000:
        return fail("note is too long (max 2000)")

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, status FROM purchase_orders WHERE id = %s FOR UPDATE",
                (po_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("purchase order not found: {}".format(po_id))
            status = row[1]

            if status in ("received", "cancelled"):
                raise _ValidationError(
                    "purchase order cannot be modified in status {}".format(status))

            has_items = data.get("items") is not None
            has_expected = "expected_date" in data
            has_note = "note" in data
            has_tax = "tax_rate" in data

            if status not in FULL_EDIT_STATUSES:
                # ordered / partial: only the delivery date and note may change.
                if has_items or has_tax:
                    raise _ValidationError(
                        "only expected_date and note can be changed once the "
                        "order is sent (status: {})".format(status))
                if not has_expected and not has_note:
                    raise _ValidationError(
                        "nothing to update: provide expected_date and/or note")
                expected_date = _parse_expected_date(data) if has_expected else None
                cur.execute(
                    "UPDATE purchase_orders SET "
                    "expected_date = COALESCE(%s::date, expected_date), "
                    "note = COALESCE(%s, note) WHERE id = %s",
                    (expected_date, note, po_id),
                )
            else:
                # Draft: full edit. Items are replaced wholesale when provided.
                expected_date = _parse_expected_date(data) if has_expected else None
                tax_rate = _parse_tax_rate(data) if has_tax else None

                if has_items:
                    lines = _parse_items(cur, data.get("items"))
                    if tax_rate is None:
                        cur.execute(
                            "SELECT tax_rate FROM purchase_orders WHERE id = %s",
                            (po_id,),
                        )
                        tax_rate = cur.fetchone()[0]
                    subtotal, discount_total, tax_total, total = _compute_totals(
                        lines, tax_rate)
                    _replace_items(cur, po_id, lines)
                    cur.execute(
                        "UPDATE purchase_orders SET subtotal = %s, "
                        "discount_total = %s, tax_rate = %s, tax_total = %s, "
                        "total = %s, expected_date = COALESCE(%s::date, expected_date), "
                        "note = COALESCE(%s, note) WHERE id = %s",
                        (subtotal, discount_total, tax_rate, tax_total, total,
                         expected_date, note, po_id),
                    )
                else:
                    if not has_expected and not has_note and tax_rate is None:
                        raise _ValidationError(
                            "nothing to update: provide items, expected_date, "
                            "note and/or tax_rate")
                    if tax_rate is not None:
                        cur.execute(
                            "SELECT subtotal FROM purchase_orders WHERE id = %s",
                            (po_id,),
                        )
                        subtotal = cur.fetchone()[0]
                        tax_total = (subtotal * tax_rate / Decimal(100)).quantize(_CENTS)
                        cur.execute(
                            "UPDATE purchase_orders SET tax_rate = %s, "
                            "tax_total = %s, total = subtotal + %s WHERE id = %s",
                            (tax_rate, tax_total, tax_total, po_id),
                        )
                    else:
                        cur.execute(
                            "UPDATE purchase_orders SET "
                            "expected_date = COALESCE(%s::date, expected_date), "
                            "note = COALESCE(%s, note) WHERE id = %s",
                            (expected_date, note, po_id),
                        )

        conn.commit()
        _log("updated purchase order (id={})".format(po_id))
        return _detail(conn, po_id)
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
        _log("FAILED update: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))


def _send(conn, po_id):
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, number, status FROM purchase_orders "
                "WHERE id = %s FOR UPDATE",
                (po_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("purchase order not found: {}".format(po_id))
            status = row[2]
            if status not in ("draft", "ordered"):
                raise _ValidationError(
                    "only a draft purchase order can be sent (status: {})".format(status))
            if status == "draft":
                cur.execute(
                    "UPDATE purchase_orders SET status = 'ordered', ordered_at = now() "
                    "WHERE id = %s",
                    (po_id,),
                )
        conn.commit()
        _log("{} purchase order {} (id={})".format(
            "sent" if status == "draft" else "already sent (idempotent)",
            row[1], po_id))
        return _detail(conn, po_id)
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
        _log("FAILED send: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))


def _cancel(conn, po_id, data):
    reason = _clean_str(data.get("reason"))
    if reason is not None and len(reason) > 500:
        return fail("reason is too long (max 500)")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, number, status, note FROM purchase_orders "
                "WHERE id = %s FOR UPDATE",
                (po_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("purchase order not found: {}".format(po_id))
            status = row[2]
            if status == "cancelled":
                pass  # Idempotent: the order was already cancelled.
            elif status == "partial":
                raise _ValidationError(
                    "cannot cancel a partially received purchase order; "
                    "cancel its goods receipts first")
            elif status == "received":
                raise _ValidationError(
                    "cannot cancel a fully received purchase order")
            elif status in CANCELABLE_STATUSES:
                # Build the cancellation note in Python: SQL string concatenation
                # with a NULL note would silently drop it (NULL || text = NULL).
                new_note = row[3]
                if reason:
                    stamp = "Cancelled: {}".format(reason)
                    new_note = "{}\n{}".format(new_note, stamp) if new_note else stamp
                cur.execute(
                    "UPDATE purchase_orders SET status = 'cancelled', note = %s "
                    "WHERE id = %s",
                    (new_note, po_id),
                )
            else:
                raise _ValidationError(
                    "purchase order cannot be cancelled in status {}".format(status))
        conn.commit()
        _log("cancelled purchase order {} (id={})".format(row[1], po_id))
        return _detail(conn, po_id)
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
            po_id = _resolve_po_id(args, data)
            if po_id:
                return _detail(conn, po_id)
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