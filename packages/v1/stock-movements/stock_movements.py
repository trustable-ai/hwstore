"""
v1/stock-movements — Append-only stock movement ledger API.

Public action. Read-only by design:

  GET   /api/my/v1/stock-movements   stock movement history (filters, pagination)

inventory_movements is an append-only ledger protected by the
trg_movements_immutable trigger — the database rejects any UPDATE or DELETE on
it. Movements are created automatically by v1/sales when a sale completes and by
v1/inventory for manual entry / exit / adjustment / transfer operations. This
endpoint exposes no create, update or delete path, so historical movements can
never be silently modified through the API; corrections are always new
compensating movements (see v1/inventory operation=adjustment).

Query parameters:
  variant_id      filter by variant
  product_id      filter by product (all of its variants)
  warehouse_id    filter by warehouse
  movement_type   purchase | sale | sale_return | adjustment | transfer | damage | count
  doc_type        sale | return | quote | po | receipt | adjustment | transfer
  date_from       YYYY-MM-DD (inclusive, on the movement date)
  date_to         YYYY-MM-DD (inclusive, on the movement date)
  q               search product name / SKU / document number
  sort            created_at | qty        (default created_at)
  order           asc | desc              (default desc)
  page            1-based page number     (default 1)
  per_page        page size, 1..100       (default 20)

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {items, total, page, per_page, total_pages}, "error": null}
"""

import json
import re


RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

MOVEMENT_TYPES = ("purchase", "sale", "sale_return", "adjustment", "transfer", "damage", "count")
DOC_TYPES = ("sale", "return", "quote", "po", "receipt", "adjustment", "transfer")

SORT_COLUMNS = {
    "created_at": "m.created_at",
    "qty": "m.qty",
}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _log(message):
    print("[v1/stock-movements] {}".format(message), flush=True)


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


def _num(value):
    if value is None:
        return None
    return float(value)


def _dt(value):
    if value is None:
        return None
    return value.isoformat()


_LIST_SELECT = (
    "SELECT m.id, m.created_at, m.movement_type, m.qty, "
    "m.warehouse_id, w.code, w.name, "
    "m.variant_id, v.sku, "
    "p.id AS product_id, p.name AS product_name, "
    "u.code AS uom_code, u.name AS uom_name, "
    "m.doc_type, m.doc_id, m.document_number, "
    "m.unit_cost, "
    "m.user_id, usr.full_name, "
    "m.note "
    "FROM inventory_movements m "
    "JOIN warehouses w ON w.id = m.warehouse_id "
    "JOIN product_variants v ON v.id = m.variant_id "
    "JOIN products p ON p.id = v.product_id "
    "LEFT JOIN units_of_measure u ON u.id = v.uom_id "
    "LEFT JOIN users usr ON usr.id = m.user_id"
)


def _list_item(r):
    return {
        "id": r[0],
        "created_at": _dt(r[1]),
        "movement_type": r[2],
        "qty": _num(r[3]),
        "warehouse": {"id": r[4], "code": r[5], "name": r[6]},
        "variant_id": r[7],
        "sku": r[8],
        "product_id": r[9],
        "product_name": r[10],
        "unit": {"code": r[11], "name": r[12]} if r[11] else None,
        "doc_type": r[13],
        "doc_id": r[14],
        "document_number": r[15],
        "unit_cost": _num(r[16]),
        "user": {"id": r[17], "full_name": r[18]} if r[17] else None,
        "note": r[19],
    }


def _list(conn, data):
    variant_id = _to_int(data.get("variant_id"))
    product_id = _to_int(data.get("product_id"))
    warehouse_id = _to_int(data.get("warehouse_id"))
    movement_type = _clean_str(data.get("movement_type"))
    doc_type = _clean_str(data.get("doc_type"))
    date_from = _clean_str(data.get("date_from"))
    date_to = _clean_str(data.get("date_to"))
    q = _clean_str(data.get("q"))
    sort = _clean_str(data.get("sort")) or "created_at"
    order = (_clean_str(data.get("order")) or "desc").lower()
    page = _to_int(data.get("page")) or 1
    per_page = _to_int(data.get("per_page")) or 20
    page = max(1, page)
    per_page = max(1, min(100, per_page))

    if movement_type is not None and movement_type not in MOVEMENT_TYPES:
        return fail("movement_type must be one of {}".format(", ".join(MOVEMENT_TYPES)))
    if doc_type is not None and doc_type not in DOC_TYPES:
        return fail("doc_type must be one of {}".format(", ".join(DOC_TYPES)))
    if date_from is not None and not DATE_RE.match(date_from):
        return fail("date_from must be YYYY-MM-DD")
    if date_to is not None and not DATE_RE.match(date_to):
        return fail("date_to must be YYYY-MM-DD")
    if sort not in SORT_COLUMNS:
        sort = "created_at"
    if order not in ("asc", "desc"):
        order = "desc"

    where = []
    params = []
    if variant_id:
        where.append("m.variant_id = %s")
        params.append(variant_id)
    if product_id:
        where.append("v.product_id = %s")
        params.append(product_id)
    if warehouse_id:
        where.append("m.warehouse_id = %s")
        params.append(warehouse_id)
    if movement_type:
        where.append("m.movement_type = %s")
        params.append(movement_type)
    if doc_type:
        where.append("m.doc_type = %s")
        params.append(doc_type)
    if date_from:
        where.append("m.created_at >= %s::date")
        params.append(date_from)
    if date_to:
        where.append("m.created_at < (%s::date + 1)")
        params.append(date_to)
    if q:
        where.append("(p.name ILIKE %s OR v.sku ILIKE %s OR m.document_number ILIKE %s)")
        like = "%{}%".format(q)
        params.extend([like, like, like])

    where_sql = (" WHERE " + " AND ".join(where)) if where else ""
    order_col = SORT_COLUMNS[sort]
    order_dir = "ASC" if order == "asc" else "DESC"

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM inventory_movements m "
                "JOIN product_variants v ON v.id = m.variant_id "
                "JOIN products p ON p.id = v.product_id "
                "JOIN warehouses w ON w.id = m.warehouse_id" + where_sql,
                tuple(params),
            )
            total = cur.fetchone()[0]

            cur.execute(
                _LIST_SELECT + where_sql +
                " ORDER BY {} {}, m.id DESC LIMIT %s OFFSET %s".format(order_col, order_dir),
                tuple(params) + (per_page, (page - 1) * per_page),
            )
            items = [_list_item(r) for r in cur.fetchall()]

        return ok({
            "items": items,
            "total": total,
            "page": page,
            "per_page": per_page,
            "total_pages": (total + per_page - 1) // per_page if per_page else 0,
        })
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("FAILED list: {}: {}".format(type(exc).__name__, exc))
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
        return fail("Method not allowed: {}".format(method))
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("UNHANDLED: {}: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))