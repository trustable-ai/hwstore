"""
v1/barcodes — barcode assignment, lookup and management API.

Public action. One endpoint, branched on __ow_method:

  GET    /api/my/v1/barcodes                 list barcodes (paginated, filterable)
  GET    /api/my/v1/barcodes?code=<code>     exact lookup (scanner flow):
                                             matches barcodes.code OR a product
                                             alternative code and returns the
                                             full product/variant payload
  POST   /api/my/v1/barcodes                 assign barcode
                                             {variant_id, code, symbology?,
                                              is_primary?, label?}
  PUT    /api/my/v1/barcodes                 update barcode
                                             {id, label?, status?, is_primary?}
  DELETE /api/my/v1/barcodes                 delete barcode {id}

List query parameters:
  q                 search code / product name / SKU
  product_id        restrict to one product
  include_disabled  true -> include disabled barcodes
  page / per_page   pagination (per_page 1..100, default 20)

Server-side validation: code must be 4..64 alphanumeric characters
(dashes/underscores allowed), unique across barcodes and alternative codes;
symbology must be one of EAN13, EAN8, CODE128, QR, INTERNAL; the variant must
exist and not be archived.

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json
import re

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

VALID_SYMBOLGIES = {"EAN13", "EAN8", "CODE128", "QR", "INTERNAL"}
VALID_STATUSES = {"active", "printed", "disabled"}

_CODE_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/barcodes] {}".format(message), flush=True)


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


def _validate_code(code):
    if not code:
        raise _ValidationError("code is required")
    if not _CODE_RE.match(code):
        raise _ValidationError(
            "code must be 4-64 letters, digits, dashes or underscores"
        )


def _variant_payload(cur, variant_id):
    """Return the product/variant payload for a variant id, or None."""
    cur.execute(
        "SELECT v.id AS variant_id, v.sku, v.retail_price, v.cost_price, "
        "v.min_price, v.is_package, v.pack_qty, "
        "p.id AS product_id, p.name, p.tax_rate, "
        "c.name AS category_name, c.slug AS category_slug, "
        "b.name AS brand_name, "
        "COALESCE(img.url, '') AS image_url, "
        "COALESCE(inv.qty_on_hand, 0) AS qty_on_hand, "
        "COALESCE(inv.qty_reserved, 0) AS qty_reserved "
        "FROM product_variants v "
        "JOIN products p ON p.id = v.product_id AND p.deleted_at IS NULL "
        "JOIN product_categories c ON c.id = p.category_id "
        "LEFT JOIN brands b ON b.id = p.brand_id "
        "LEFT JOIN LATERAL ( "
        "    SELECT pi.url FROM product_images pi "
        "    WHERE pi.product_id = p.id AND pi.is_primary "
        "    ORDER BY pi.sort_order, pi.id LIMIT 1 "
        ") img ON TRUE "
        "LEFT JOIN LATERAL ( "
        "    SELECT SUM(i.qty_on_hand) AS qty_on_hand, "
        "           SUM(i.qty_reserved) AS qty_reserved "
        "    FROM inventory i WHERE i.variant_id = v.id "
        ") inv ON TRUE "
        "WHERE v.id = %s AND v.deleted_at IS NULL",
        (variant_id,),
    )
    row = cur.fetchone()
    if not row:
        return None
    cols = [d[0] for d in cur.description]
    r = dict(zip(cols, row))
    return {
        "product_id": r["product_id"],
        "product_name": r["name"],
        "category": {"name": r["category_name"], "slug": r["category_slug"]},
        "brand": r["brand_name"],
        "tax_rate": _num(r["tax_rate"]),
        "image_url": r["image_url"] or None,
        "variant": {
            "id": r["variant_id"],
            "sku": r["sku"],
            "retail_price": _num(r["retail_price"]),
            "cost_price": _num(r["cost_price"]),
            "min_price": _num(r["min_price"]),
            "is_package": r["is_package"],
            "pack_qty": r["pack_qty"],
            "available": _num(r["qty_on_hand"]) - _num(r["qty_reserved"]),
        },
    }


def _lookup(conn, code):
    """Scanner flow: exact match on a barcode or alternative code."""
    code = _clean_str(code)
    if not code:
        return fail("code is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT variant_id, code, symbology FROM barcodes "
                "WHERE code = %s AND status <> 'disabled'",
                (code,),
            )
            row = cur.fetchone()
            match_type = "barcode"
            if not row:
                cur.execute(
                    "SELECT variant_id, code, kind FROM product_alt_codes "
                    "WHERE code = %s",
                    (code,),
                )
                row = cur.fetchone()
                match_type = "alt_code" if row else None
            if not row:
                return fail("no product found for code: {}".format(code))
            payload = _variant_payload(cur, row[0])
            if not payload:
                return fail("no product found for code: {}".format(code))
            payload["matched_code"] = row[1]
            payload["match_type"] = match_type
            if match_type == "barcode":
                payload["symbology"] = row[2]
            return ok(payload)
    except _ValidationError as e:
        return fail(str(e))
    except Exception as e:
        _log("lookup FAILED {}".format(e))
        return fail(e)


def _list(conn, data):
    conditions = ["1 = 1"]
    params = []
    q = _clean_str(data.get("q"))
    if q:
        conditions.append(
            "(b.code ILIKE %s OR p.name ILIKE %s OR v.sku ILIKE %s)"
        )
        like = "%{}%".format(q)
        params.extend([like, like, like])
    product_id = _to_int(data.get("product_id"))
    if product_id:
        conditions.append("p.id = %s")
        params.append(product_id)
    if not _to_bool(data.get("include_disabled")):
        conditions.append("b.status <> 'disabled'")
    where = " AND ".join(conditions)

    try:
        page = _to_int(data.get("page")) or 1
        per_page = _to_int(data.get("per_page")) or 20
        page = max(1, page)
        per_page = min(100, max(1, per_page))

        with conn.cursor() as cur:
            cur.execute(
                "SELECT COUNT(*) FROM barcodes b "
                "JOIN product_variants v ON v.id = b.variant_id "
                "JOIN products p ON p.id = v.product_id "
                "WHERE " + where,
                params,
            )
            total = cur.fetchone()[0]

            cur.execute(
                "SELECT b.id, b.code, b.symbology, b.is_primary, b.label, "
                "b.status, b.created_at, b.variant_id, v.sku, "
                "p.id AS product_id, p.name AS product_name, "
                "v.retail_price "
                "FROM barcodes b "
                "JOIN product_variants v ON v.id = b.variant_id "
                "JOIN products p ON p.id = v.product_id "
                "WHERE " + where + " "
                "ORDER BY p.name, b.code "
                "LIMIT %s OFFSET %s",
                params + [per_page, (page - 1) * per_page],
            )
            rows = cur.fetchall()
        items = []
        for r in rows:
            items.append({
                "id": r[0],
                "code": r[1],
                "symbology": r[2],
                "is_primary": r[3],
                "label": r[4],
                "status": r[5],
                "created_at": _dt(r[6]),
                "variant_id": r[7],
                "sku": r[8],
                "product_id": r[9],
                "product_name": r[10],
                "retail_price": _num(r[11]),
            })
        return ok({
            "items": items,
            "total": total,
            "page": page,
            "per_page": per_page,
            "total_pages": (total + per_page - 1) // per_page,
        })
    except Exception as e:
        _log("list FAILED {}".format(e))
        return fail(e)


def _create(conn, data):
    variant_id = _to_int(data.get("variant_id"))
    if not variant_id:
        return fail("variant_id is required")
    code = _clean_str(data.get("code"))
    symbology = _clean_str(data.get("symbology")) or "EAN13"
    if symbology not in VALID_SYMBOLGIES:
        return fail("symbology must be one of {}".format(
            ", ".join(sorted(VALID_SYMBOLGIES))))
    is_primary = _to_bool(data.get("is_primary"))
    label = _clean_str(data.get("label"))
    try:
        _validate_code(code)
    except _ValidationError as e:
        return fail(str(e))
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM product_variants "
                "WHERE id = %s AND deleted_at IS NULL",
                (variant_id,),
            )
            if not cur.fetchone():
                return fail("variant not found")
            cur.execute(
                "SELECT id FROM barcodes WHERE code = %s", (code,)
            )
            if cur.fetchone():
                return fail("barcode already exists: {}".format(code))
            cur.execute(
                "SELECT id FROM product_alt_codes WHERE code = %s", (code,)
            )
            if cur.fetchone():
                return fail("code already used as alternative code: {}".format(code))
            if is_primary:
                cur.execute(
                    "UPDATE barcodes SET is_primary = FALSE "
                    "WHERE variant_id = %s",
                    (variant_id,),
                )
            cur.execute(
                "INSERT INTO barcodes (variant_id, code, symbology, is_primary, "
                "label, status) VALUES (%s, %s, %s, %s, %s, 'active') "
                "RETURNING id",
                (variant_id, code, symbology, is_primary, label),
            )
            barcode_id = cur.fetchone()[0]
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
    _log("assigned barcode {} to variant {}".format(code, variant_id))
    return ok({"id": barcode_id, "variant_id": variant_id, "code": code,
               "symbology": symbology, "is_primary": is_primary,
               "label": label, "status": "active"})


def _update(conn, data):
    barcode_id = _to_int(data.get("id"))
    if not barcode_id:
        return fail("id is required")
    sets = []
    params = []
    if "label" in data:
        sets.append("label = %s")
        params.append(_clean_str(data.get("label")))
    if "status" in data:
        status = _clean_str(data.get("status"))
        if status not in VALID_STATUSES:
            return fail("status must be one of {}".format(
                ", ".join(sorted(VALID_STATUSES))))
        sets.append("status = %s")
        params.append(status)
    if "is_primary" in data:
        sets.append("is_primary = %s")
        params.append(_to_bool(data.get("is_primary")))
    if not sets:
        return fail("no updatable fields provided")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT variant_id, is_primary FROM barcodes WHERE id = %s",
                (barcode_id,),
            )
            row = cur.fetchone()
            if not row:
                return fail("barcode not found")
            variant_id, was_primary = row[0], row[1]
            if _to_bool(data.get("is_primary")) and not was_primary:
                cur.execute(
                    "UPDATE barcodes SET is_primary = FALSE "
                    "WHERE variant_id = %s",
                    (variant_id,),
                )
            params.append(barcode_id)
            cur.execute(
                "UPDATE barcodes SET " + ", ".join(sets) + " WHERE id = %s",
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
    _log("updated barcode {}".format(barcode_id))
    return ok({"id": barcode_id, "updated": True})


def _delete(conn, data):
    barcode_id = _to_int(data.get("id"))
    if not barcode_id:
        return fail("id is required")
    try:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM barcodes WHERE id = %s RETURNING id",
                        (barcode_id,))
            if not cur.fetchone():
                return fail("barcode not found")
        conn.commit()
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("delete FAILED {}".format(e))
        return fail(e)
    _log("deleted barcode {}".format(barcode_id))
    return ok({"id": barcode_id, "deleted": True})


def main(args, ctx=None):
    if not isinstance(args, dict):
        return fail("args must be a JSON object")
    if not ctx or not hasattr(ctx, "POSTGRESQL"):
        return fail("Database not configured")

    method = request_method(args)
    data = request_data(args)
    conn = ctx.POSTGRESQL

    if method == "GET":
        code = _clean_str(data.get("code"))
        if code:
            return _lookup(conn, code)
        return _list(conn, data)
    if method == "POST":
        return _create(conn, data)
    if method in ("PUT", "PATCH"):
        return _update(conn, data)
    if method == "DELETE":
        return _delete(conn, data)
    return fail("Method not allowed: {}".format(method))