"""
v1/discounts — discount rules API.

Public action. One endpoint, branched on __ow_method:

  GET    /api/my/v1/discounts             list discount rules
                                          (include_inactive=true for all)
  POST   /api/my/v1/discounts             create rule
                                          {name, kind, amount, description?,
                                           min_qty?, category_id?, brand_id?}
  PUT    /api/my/v1/discounts             update rule {id, ...same fields}
  DELETE /api/my/v1/discounts             delete rule {id}

Rule semantics:
  kind    'percent' -> amount is a percentage (0..100) off the line price
          'fixed'   -> amount is a fixed currency discount per unit
  min_qty minimum quantity of matching units before the rule applies
  scope   optional category_id / brand_id restriction; null scope = global

Server-side validation: name required and unique; kind in {percent, fixed};
amount >= 0 (and <= 100 for percent); min_qty >= 0; category/brand must exist.

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

VALID_KINDS = {"percent", "fixed"}


def _log(message):
    print("[v1/discounts] {}".format(message), flush=True)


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
    text = str(value).strip()
    return text or None


def _to_int(value):
    try:
        if value in (None, ""):
            return None
        return int(value)
    except (TypeError, ValueError):
        return None


def _to_decimal(value):
    try:
        if value in (None, ""):
            return None
        from decimal import Decimal, InvalidOperation
        return Decimal(str(value))
    except Exception:
        return None


def _to_bool(value):
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def _num(value):
    if value is None:
        return None
    return float(value)


def _dt(value):
    return value.isoformat() if value is not None else None


def _rule_item(r):
    return {
        "id": r[0],
        "name": r[1],
        "description": r[2],
        "kind": r[3],
        "amount": _num(r[4]),
        "min_qty": _num(r[5]),
        "category_id": r[6],
        "category_name": r[7],
        "brand_id": r[8],
        "brand_name": r[9],
        "is_active": r[10],
        "created_at": _dt(r[11]),
        "updated_at": _dt(r[12]),
    }


_RULE_SELECT = (
    "SELECT d.id, d.name, d.description, d.kind, d.amount, d.min_qty, "
    "d.category_id, c.name AS category_name, "
    "d.brand_id, b.name AS brand_name, d.is_active, d.created_at, d.updated_at "
    "FROM discount_rules d "
    "LEFT JOIN product_categories c ON c.id = d.category_id "
    "LEFT JOIN brands b ON b.id = d.brand_id "
)


def _list(conn, data):
    where = "TRUE"
    if not _to_bool(data.get("include_inactive")):
        where = "d.is_active"
    try:
        with conn.cursor() as cur:
            cur.execute(
                _RULE_SELECT + "WHERE " + where + " ORDER BY d.name",
            )
            rows = cur.fetchall()
        items = [_rule_item(r) for r in rows]
        return ok({"items": items, "total": len(items)})
    except Exception as e:
        _log("list FAILED {}".format(e))
        return fail(e)


def _validate_rule_fields(data, existing=None):
    """Validate and return (sets, params) fragments for create/update."""
    sets = []
    params = []

    if "name" in data or existing is None:
        name = _clean_str(data.get("name"))
        if not name:
            raise _ValidationError("name is required")
        if len(name) > 120:
            raise _ValidationError("name is too long (max 120)")
        sets.append("name = %s")
        params.append(name)

    if "description" in data or existing is None:
        sets.append("description = %s")
        params.append(_clean_str(data.get("description")))

    kind = data.get("kind", existing.get("kind") if existing else None)
    kind = _clean_str(kind)
    if kind not in VALID_KINDS:
        raise _ValidationError("kind must be percent or fixed")
    if "kind" in data or existing is None:
        sets.append("kind = %s")
        params.append(kind)

    amount = _to_decimal(data.get("amount"))
    if amount is None and existing is not None:
        amount = existing.get("amount")
    if amount is None:
        raise _ValidationError("amount is required")
    if amount < 0:
        raise _ValidationError("amount must be >= 0")
    if kind == "percent" and amount > 100:
        raise _ValidationError("percent amount must be <= 100")
    if "amount" in data or existing is None:
        sets.append("amount = %s")
        params.append(amount)

    min_qty = _to_decimal(data.get("min_qty"))
    if min_qty is None:
        min_qty = existing.get("min_qty") if existing else None
    if min_qty is None:
        min_qty = _to_decimal(1)
    if min_qty < 0:
        raise _ValidationError("min_qty must be >= 0")
    if "min_qty" in data or existing is None:
        sets.append("min_qty = %s")
        params.append(min_qty)

    if "category_id" in data or existing is None:
        sets.append("category_id = %s")
        params.append(_to_int(data.get("category_id")))
    if "brand_id" in data or existing is None:
        sets.append("brand_id = %s")
        params.append(_to_int(data.get("brand_id")))

    if "is_active" in data:
        sets.append("is_active = %s")
        params.append(_to_bool(data.get("is_active")))

    return sets, params


class _ValidationError(Exception):
    pass


def _create(conn, data):
    try:
        sets, params = _validate_rule_fields(data, existing=None)
    except _ValidationError as e:
        return fail(str(e))
    try:
        with conn.cursor() as cur:
            name = _clean_str(data.get("name"))
            cur.execute(
                "SELECT id FROM discount_rules WHERE name = %s", (name,)
            )
            if cur.fetchone():
                return fail("discount rule already exists: {}".format(name))
            category_id = _to_int(data.get("category_id"))
            if category_id:
                cur.execute(
                    "SELECT id FROM product_categories "
                    "WHERE id = %s AND deleted_at IS NULL",
                    (category_id,),
                )
                if not cur.fetchone():
                    return fail("category not found")
            brand_id = _to_int(data.get("brand_id"))
            if brand_id:
                cur.execute(
                    "SELECT id FROM brands WHERE id = %s AND deleted_at IS NULL",
                    (brand_id,),
                )
                if not cur.fetchone():
                    return fail("brand not found")
            cur.execute(
                "INSERT INTO discount_rules (name, description, kind, amount, "
                "min_qty, category_id, brand_id) VALUES (%s, %s, %s, %s, %s, "
                "%s, %s) RETURNING id",
                params,
            )
            rule_id = cur.fetchone()[0]
        conn.commit()
    except _ValidationError as e:
        try:
            conn.rollback()
        except Exception:
            pass
        return fail(str(e))
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("create FAILED {}".format(e))
        return fail(e)
    _log("created discount rule {}".format(rule_id))
    return ok({"id": rule_id, "name": name})


def _update(conn, data):
    rule_id = _to_int(data.get("id"))
    if not rule_id:
        return fail("id is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT name, kind, amount, min_qty FROM discount_rules "
                "WHERE id = %s",
                (rule_id,),
            )
            row = cur.fetchone()
            if not row:
                return fail("discount rule not found")
            existing = {
                "kind": row[1], "amount": row[2], "min_qty": row[3],
            }
            sets, params = _validate_rule_fields(data, existing=existing)
            if "name" in data:
                name = _clean_str(data.get("name"))
                cur.execute(
                    "SELECT id FROM discount_rules WHERE name = %s AND id != %s",
                    (name, rule_id),
                )
                if cur.fetchone():
                    return fail("discount rule already exists: {}".format(name))
            if "category_id" in data:
                category_id = _to_int(data.get("category_id"))
                if category_id:
                    cur.execute(
                        "SELECT id FROM product_categories "
                        "WHERE id = %s AND deleted_at IS NULL",
                        (category_id,),
                    )
                    if not cur.fetchone():
                        return fail("category not found")
            if "brand_id" in data:
                brand_id = _to_int(data.get("brand_id"))
                if brand_id:
                    cur.execute(
                        "SELECT id FROM brands WHERE id = %s "
                        "AND deleted_at IS NULL",
                        (brand_id,),
                    )
                    if not cur.fetchone():
                        return fail("brand not found")
            params.append(rule_id)
            cur.execute(
                "UPDATE discount_rules SET " + ", ".join(sets)
                + " WHERE id = %s",
                params,
            )
        conn.commit()
    except _ValidationError as e:
        try:
            conn.rollback()
        except Exception:
            pass
        return fail(str(e))
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("update FAILED {}".format(e))
        return fail(e)
    _log("updated discount rule {}".format(rule_id))
    return ok({"id": rule_id, "updated": True})


def _delete(conn, data):
    rule_id = _to_int(data.get("id"))
    if not rule_id:
        return fail("id is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM discount_rules WHERE id = %s RETURNING id",
                (rule_id,),
            )
            if not cur.fetchone():
                return fail("discount rule not found")
        conn.commit()
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("delete FAILED {}".format(e))
        return fail(e)
    _log("deleted discount rule {}".format(rule_id))
    return ok({"id": rule_id, "deleted": True})


def main(args, ctx=None):
    if not isinstance(args, dict):
        return fail("args must be a JSON object")
    if not ctx or not hasattr(ctx, "POSTGRESQL"):
        return fail("Database not configured")

    method = request_method(args)
    data = request_data(args)
    conn = ctx.POSTGRESQL

    if method == "GET":
        return _list(conn, data)
    if method == "POST":
        return _create(conn, data)
    if method in ("PUT", "PATCH"):
        return _update(conn, data)
    if method == "DELETE":
        return _delete(conn, data)
    return fail("Method not allowed: {}".format(method))