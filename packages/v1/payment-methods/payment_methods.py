"""
v1/payment-methods — configurable point-of-sale payment methods.

Public action. One endpoint, branched on __ow_method:

  GET  /api/my/v1/payment-methods     list payment methods
  PUT  /api/my/v1/payment-methods     update a payment method (by code)

List query parameters:
  include_inactive  true -> include disabled methods (default false)

The `code` column is the stable identifier and matches the
sale_payments.method CHECK constraint. The POS reads the active methods to
render its payment options; store staff can relabel, reorder, require a
reference, or disable methods here. New method *codes* beyond the seeded set
require a schema migration (the CHECK constraint is the DB-level backstop).

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200.
"""

import json

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/payment-methods] {}".format(message), flush=True)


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


def _to_bool(value):
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def _to_int(value):
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _dt(value):
    """TIMESTAMPTZ -> ISO-8601 string for JSON."""
    if value is None:
        return None
    return value.isoformat()


_METHOD_COLS = ("code, label, description, is_active, sort_order, "
                "requires_reference, created_at, updated_at")


def _method_row(row):
    return {
        "code": row[0],
        "label": row[1],
        "description": row[2],
        "is_active": row[3],
        "sort_order": row[4],
        "requires_reference": row[5],
        "created_at": _dt(row[6]),
        "updated_at": _dt(row[7]),
    }


# --------------------------------------------------------------------------
# OPERATIONS
# --------------------------------------------------------------------------

def _list(conn, data):
    include_inactive = _to_bool(data.get("include_inactive"))
    sql = "SELECT {} FROM payment_methods".format(_METHOD_COLS)
    if not include_inactive:
        sql += " WHERE is_active = TRUE"
    sql += " ORDER BY sort_order ASC, code ASC"
    with conn.cursor() as cur:
        cur.execute(sql)
        rows = cur.fetchall()
    conn.commit()
    items = [_method_row(r) for r in rows]
    return ok({"items": items, "total": len(items)})


def _update(conn, args, data):
    code = _clean_str(data.get("code"))
    if not code:
        return fail("code is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT {} FROM payment_methods WHERE code = %s".format(_METHOD_COLS),
                (code,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("payment method not found: {}".format(code))

            label, description = row[1], row[2]
            is_active, sort_order = row[3], row[4]
            requires_reference = row[5]

            if "label" in data:
                label = _clean_str(data.get("label"))
                if not label:
                    raise _ValidationError("label is required")
                if len(label) > 100:
                    raise _ValidationError("label is too long (max 100)")
            if "description" in data:
                description = _clean_str(data.get("description"))
                if description and len(description) > 500:
                    raise _ValidationError("description is too long (max 500)")
            if "is_active" in data:
                is_active = _to_bool(data.get("is_active"))
            if "sort_order" in data:
                sort_order = _to_int(data.get("sort_order"))
                if sort_order is None:
                    raise _ValidationError("sort_order must be an integer")
            if "requires_reference" in data:
                requires_reference = _to_bool(data.get("requires_reference"))

            cur.execute(
                "UPDATE payment_methods SET label = %s, description = %s, "
                "is_active = %s, sort_order = %s, requires_reference = %s "
                "WHERE code = %s",
                (label, description, is_active, sort_order, requires_reference, code),
            )
            conn.commit()
            cur.execute(
                "SELECT {} FROM payment_methods WHERE code = %s".format(_METHOD_COLS),
                (code,),
            )
            updated = _method_row(cur.fetchone())
        _log("updated payment method {}".format(code))
        return ok(updated)
    except _ValidationError as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        try:
            conn.rollback()
        except Exception:
            pass
        _log("FAILED update: {}: {}".format(type(exc).__name__, exc))
        return fail("{}: {}".format(type(exc).__name__, exc))


def main(args, ctx=None):
    """Platform-compatible entry point (see docs/backend-conventions.md §3)."""
    if not isinstance(args, dict):
        return fail("args must be a JSON object")
    if not ctx or not hasattr(ctx, "POSTGRESQL") or ctx.POSTGRESQL is None:
        _log("PostgreSQL binding missing — action cannot run")
        return fail("Database not configured")

    conn = ctx.POSTGRESQL
    data = request_data(args)
    method = request_method(args)

    if method == "GET":
        return _list(conn, data)
    if method == "PUT":
        return _update(conn, args, data)
    return fail("Method not allowed: {}".format(method))