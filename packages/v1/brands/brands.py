"""
v1/brands — brand management API.

Public action. One endpoint, branched on __ow_method:

  GET    /api/my/v1/brands             list brands (with live product counts)
  POST   /api/my/v1/brands             create brand {name, country?, website?}
  PUT    /api/my/v1/brands             update brand {id, name?, country?, website?, is_active?}
  DELETE /api/my/v1/brands             archive brand (soft delete, sets deleted_at)

Reference data lives in the database (never hardcoded) so the frontend can
render brand filters and selectors from the catalog. Brand names are unique
among non-deleted rows (partial unique index uq_brands_name).

Response envelope (docs/backend-conventions.md §8):
    {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

VALID_COUNTRIES = None  # free text; no artificial restriction


def _log(message):
    print("[v1/brands] {}".format(message), flush=True)


def ok(data):
    return {"success": True, "data": data, "error": None}


def fail(error):
    return {"success": False, "data": {}, "error": str(error)}


def request_method(args):
    return (args.get("__ow_method") or args.get("method") or "GET").upper()


def request_data(args):
    """Merge body/query fields; top-level fields win over body fields."""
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


def _brand_item(r):
    return {
        "id": r[0],
        "name": r[1],
        "country": r[2],
        "website": r[3],
        "is_active": r[4],
        "product_count": r[5],
    }


_LIST_SQL = (
    "SELECT b.id, b.name, b.country, b.website, b.is_active, "
    "       COUNT(p.id) AS product_count "
    "FROM brands b "
    "LEFT JOIN products p ON p.brand_id = b.id AND p.deleted_at IS NULL "
    "WHERE b.deleted_at IS NULL "
)


def _list(conn, data):
    conditions = []
    params = []
    if not _to_bool(data.get("include_inactive")):
        conditions.append("b.is_active")
    where = " AND ".join(conditions) if conditions else "TRUE"
    try:
        with conn.cursor() as cur:
            cur.execute(
                _LIST_SQL + "AND " + where + " GROUP BY b.id, b.name, b.country, "
                "b.website, b.is_active ORDER BY b.name",
                params,
            )
            rows = cur.fetchall()
        items = [_brand_item(r) for r in rows]
        return ok({"items": items, "total": len(items)})
    except Exception as e:
        _log("list FAILED {}".format(e))
        return fail(e)


def _to_bool(value):
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def _create(conn, data):
    name = _clean_str(data.get("name"))
    if not name:
        return fail("name is required")
    if len(name) > 120:
        return fail("name is too long (max 120)")
    country = _clean_str(data.get("country"))
    website = _clean_str(data.get("website"))
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM brands WHERE name = %s AND deleted_at IS NULL",
                (name,),
            )
            if cur.fetchone():
                return fail("brand already exists: {}".format(name))
            cur.execute(
                "INSERT INTO brands (name, country, website) "
                "VALUES (%s, %s, %s) RETURNING id",
                (name, country, website),
            )
            brand_id = cur.fetchone()[0]
        conn.commit()
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("create FAILED {}".format(e))
        return fail(e)
    _log("created brand {}".format(brand_id))
    return ok({"id": brand_id, "name": name, "country": country,
               "website": website, "is_active": True, "product_count": 0})


def _update(conn, data):
    brand_id = _to_int(data.get("id"))
    if not brand_id:
        return fail("id is required")
    sets = []
    params = []
    if "name" in data:
        name = _clean_str(data.get("name"))
        if not name:
            return fail("name cannot be empty")
        sets.append("name = %s")
        params.append(name)
    if "country" in data:
        sets.append("country = %s")
        params.append(_clean_str(data.get("country")))
    if "website" in data:
        sets.append("website = %s")
        params.append(_clean_str(data.get("website")))
    if "is_active" in data:
        sets.append("is_active = %s")
        params.append(_to_bool(data.get("is_active")))
    if not sets:
        return fail("no updatable fields provided")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM brands WHERE id = %s AND deleted_at IS NULL",
                (brand_id,),
            )
            if not cur.fetchone():
                return fail("brand not found")
            if "name" in data:
                cur.execute(
                    "SELECT id FROM brands WHERE name = %s AND deleted_at IS NULL "
                    "AND id != %s",
                    (_clean_str(data.get("name")), brand_id),
                )
                if cur.fetchone():
                    return fail("brand already exists: {}".format(
                        _clean_str(data.get("name"))))
            params.append(brand_id)
            cur.execute(
                "UPDATE brands SET " + ", ".join(sets) + " WHERE id = %s",
                params,
            )
        conn.commit()
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("update FAILED {}".format(e))
        return fail(e)
    _log("updated brand {}".format(brand_id))
    return ok({"id": brand_id, "updated": True})


def _archive(conn, data):
    brand_id = _to_int(data.get("id"))
    if not brand_id:
        return fail("id is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE brands SET deleted_at = now() "
                "WHERE id = %s AND deleted_at IS NULL RETURNING id",
                (brand_id,),
            )
            if not cur.fetchone():
                return fail("brand not found")
        conn.commit()
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("archive FAILED {}".format(e))
        return fail(e)
    _log("archived brand {}".format(brand_id))
    return ok({"id": brand_id, "archived": True})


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
        return _archive(conn, data)
    return fail("Method not allowed: {}".format(method))