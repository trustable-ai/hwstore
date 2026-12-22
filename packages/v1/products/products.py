"""
v1/products — product catalog API.

Public action. One endpoint, branched on __ow_method:

  GET    /api/my/v1/products             list (search, filter, paginate)
  GET    /api/my/v1/products?id=<id>     product detail
  POST   /api/my/v1/products             create product (+ variant, image, barcode, stock)
  PUT    /api/my/v1/products             update product (or restore when restore=true)
  DELETE /api/my/v1/products             archive product (soft delete, sets deleted_at)

List query parameters:
  q                 search name / SKU / barcode / description
  barcode           exact barcode or alternative-code lookup (scanner flow)
  category          category slug or id
  brand             brand id or name
  in_stock          true -> only products with available stock > 0
  include_archived  true -> include archived (soft-deleted) products
  sort              name | price | stock | created | updated   (default name)
  order             asc | desc                                  (default asc)
  page              1-based page number                         (default 1)
  per_page          page size, 1..100                           (default 20)

Stable internal identifier: every product keeps its immutable BIGINT `id`
(products.id). SKUs live on variants and may change; the product id never does.

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json
from decimal import Decimal, InvalidOperation

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

VALID_SYMBOLGIES = {"EAN13", "EAN8", "CODE128", "QR", "INTERNAL"}

SORT_COLUMNS = {
    "name": "p.name",
    "price": "v.retail_price",
    "stock": "inv.qty_on_hand",
    "created": "p.created_at",
    "updated": "p.updated_at",
}


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/products] {}".format(message), flush=True)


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


def _to_bool(value):
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    return str(value).strip().lower() in ("1", "true", "yes", "on")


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


def _resolve_product_id(args, data):
    """Item id from body/query first, __ow_path as fallback (contract item ids)."""
    for key in ("id", "product_id"):
        pid = _to_int(data.get(key))
        if pid:
            return pid
    raw_path = str(args.get("__ow_path") or args.get("path") or "").strip("/")
    if raw_path:
        parts = [p for p in raw_path.split("/") if p]
        if "products" in parts:
            i = parts.index("products")
            if i + 1 < len(parts):
                return _to_int(parts[i + 1])
        if parts:
            return _to_int(parts[-1])
    return None


# --------------------------------------------------------------------------
# LIST
# --------------------------------------------------------------------------

_VARIANT_LATERAL = """
LEFT JOIN LATERAL (
    SELECT v2.id, v2.sku, v2.retail_price, v2.cost_price, v2.min_price,
           v2.is_package, v2.pack_qty, v2.shelf_location,
           v2.reorder_point, v2.uom_id
    FROM product_variants v2
    WHERE v2.product_id = p.id AND v2.deleted_at IS NULL
    ORDER BY v2.id ASC LIMIT 1
) v ON TRUE
"""

_INVENTORY_LATERAL = """
LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(i.qty_on_hand), 0) AS qty_on_hand,
           COALESCE(SUM(i.qty_reserved), 0) AS qty_reserved
    FROM inventory i
    WHERE i.variant_id = v.id
) inv ON TRUE
"""

_BARCODE_LATERAL = """
LEFT JOIN LATERAL (
    SELECT b2.code
    FROM barcodes b2
    WHERE b2.variant_id = v.id AND b2.status = 'active'
    ORDER BY b2.is_primary DESC, b2.id ASC LIMIT 1
) bc ON TRUE
"""

_IMAGE_LATERAL = """
LEFT JOIN LATERAL (
    SELECT pi.url
    FROM product_images pi
    WHERE pi.product_id = p.id
    ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1
) img ON TRUE
"""


def _list_filters(data):
    conditions = []
    params = []
    if not _to_bool(data.get("include_archived")):
        conditions.append("p.deleted_at IS NULL")
    q = _clean_str(data.get("q"))
    if q:
        conditions.append(
            "(p.name ILIKE %s OR v.sku ILIKE %s OR bc.code ILIKE %s "
            "OR p.description ILIKE %s)"
        )
        like = "%" + q + "%"
        params.extend([like, like, like, like])
    category = _clean_str(data.get("category"))
    if category:
        conditions.append("(c.slug = %s OR c.id::text = %s)")
        params.extend([category, category])
    brand = _clean_str(data.get("brand"))
    if brand:
        conditions.append("(b.id::text = %s OR b.name = %s)")
        params.extend([brand, brand])
    if _to_bool(data.get("in_stock")):
        conditions.append("(inv.qty_on_hand - inv.qty_reserved) > 0")
    barcode = _clean_str(data.get("barcode"))
    if barcode:
        # Scanner flow: exact match on a registered barcode or an alternative
        # product code (manufacturer / supplier / internal).
        conditions.append(
            "(EXISTS (SELECT 1 FROM barcodes bx WHERE bx.variant_id = v.id "
            "AND bx.code = %s) "
            "OR EXISTS (SELECT 1 FROM product_alt_codes ax "
            "JOIN product_variants vx ON vx.id = ax.variant_id "
            "WHERE vx.product_id = p.id AND ax.code = %s))"
        )
        params.extend([barcode, barcode])
    where = " AND ".join(conditions) if conditions else "TRUE"
    return where, params


def _list_item(r):
    qty_on_hand = _num(r["qty_on_hand"]) or 0.0
    qty_reserved = _num(r["qty_reserved"]) or 0.0
    return {
        "id": r["id"],
        "name": r["name"],
        "description": r["description"],
        "tax_rate": _num(r["tax_rate"]),
        "is_sample_data": r["is_sample_data"],
        "is_active": r["is_active"],
        "is_archived": r["deleted_at"] is not None,
        "created_at": _dt(r["created_at"]),
        "category": {
            "id": r["category_id"],
            "name": r["category_name"],
            "slug": r["category_slug"],
        },
        "brand": (
            {"id": r["brand_id"], "name": r["brand_name"]} if r["brand_id"] else None
        ),
        "variant": (
            {
                "id": r["variant_id"],
                "sku": r["sku"],
                "retail_price": _num(r["retail_price"]),
                "cost_price": _num(r["cost_price"]),
                "min_price": _num(r["min_price"]),
                "is_package": r["is_package"],
                "pack_qty": r["pack_qty"],
                "shelf_location": r["shelf_location"],
                "reorder_point": _num(r["reorder_point"]),
                "uom": (
                    {"code": r["uom_code"], "name": r["uom_name"]}
                    if r["uom_code"]
                    else None
                ),
            }
            if r["variant_id"]
            else None
        ),
        "qty_on_hand": qty_on_hand,
        "qty_reserved": qty_reserved,
        "available": qty_on_hand - qty_reserved,
        "image_url": r["image_url"],
        "barcode": r["barcode"],
    }


def _list(conn, data):
    where, params = _list_filters(data)
    sort = SORT_COLUMNS.get(_clean_str(data.get("sort")) or "name", "p.name")
    order = "DESC" if (_clean_str(data.get("order")) or "asc").lower() == "desc" else "ASC"

    page = _to_int(data.get("page")) or 1
    per_page = _to_int(data.get("per_page")) or 20
    page = max(1, page)
    per_page = max(1, min(per_page, 100))
    offset = (page - 1) * per_page

    from_sql = (
        "FROM products p "
        "JOIN product_categories c ON c.id = p.category_id "
        "LEFT JOIN brands b ON b.id = p.brand_id "
        + _VARIANT_LATERAL
        + _INVENTORY_LATERAL
        + _BARCODE_LATERAL
    )

    try:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) " + from_sql + " WHERE " + where, params)
            total = cur.fetchone()[0]

            cur.execute(
                "SELECT p.id, p.name, p.description, p.tax_rate, p.is_sample_data, "
                "p.is_active, p.created_at, p.deleted_at, "
                "c.id AS category_id, c.name AS category_name, c.slug AS category_slug, "
                "b.id AS brand_id, b.name AS brand_name, "
                "v.id AS variant_id, v.sku, v.retail_price, v.cost_price, v.min_price, "
                "v.is_package, v.pack_qty, "
                "v.shelf_location, v.reorder_point, "
                "u.code AS uom_code, u.name AS uom_name, "
                "inv.qty_on_hand, inv.qty_reserved, "
                "img.url AS image_url, "
                "bc.code AS barcode "
                + from_sql
                + "LEFT JOIN units_of_measure u ON u.id = v.uom_id "
                + _IMAGE_LATERAL
                + " WHERE " + where
                + " ORDER BY " + sort + " " + order + " NULLS LAST"
                + " LIMIT %s OFFSET %s",
                params + [per_page, offset],
            )
            cols = [d[0] for d in cur.description]
            rows = cur.fetchall()
        items = [_list_item(dict(zip(cols, row))) for row in rows]
        total_pages = (total + per_page - 1) // per_page
        return ok({
            "items": items,
            "total": total,
            "page": page,
            "per_page": per_page,
            "total_pages": total_pages,
        })
    except Exception as e:
        _log("list FAILED {}".format(e))
        return fail(e)


# --------------------------------------------------------------------------
# DETAIL
# --------------------------------------------------------------------------

def _get_detail(conn, product_id):
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT p.id, p.name, p.description, p.tax_rate, p.is_sample_data, "
                "p.is_active, p.created_at, p.updated_at, p.deleted_at, "
                "c.id AS category_id, c.name AS category_name, c.slug AS category_slug, "
                "b.id AS brand_id, b.name AS brand_name, b.country AS brand_country "
                "FROM products p "
                "JOIN product_categories c ON c.id = p.category_id "
                "LEFT JOIN brands b ON b.id = p.brand_id "
                "WHERE p.id = %s",
                (product_id,),
            )
            prow = cur.fetchone()
            if not prow:
                return fail("product not found")
            pcols = [d[0] for d in cur.description]
            p = dict(zip(pcols, prow))

            cur.execute(
                "SELECT v.id, v.sku, v.retail_price, v.cost_price, v.min_price, "
                "v.is_package, v.pack_qty, v.shelf_location, "
                "v.reorder_point, v.is_active, "
                "u.code AS uom_code, u.name AS uom_name, u.decimals AS uom_decimals, "
                "COALESCE(inv.qty_on_hand, 0) AS qty_on_hand, "
                "COALESCE(inv.qty_reserved, 0) AS qty_reserved "
                "FROM product_variants v "
                "JOIN units_of_measure u ON u.id = v.uom_id "
                "LEFT JOIN LATERAL ( "
                "  SELECT SUM(i.qty_on_hand) AS qty_on_hand, "
                "         SUM(i.qty_reserved) AS qty_reserved "
                "  FROM inventory i WHERE i.variant_id = v.id "
                ") inv ON TRUE "
                "WHERE v.product_id = %s AND v.deleted_at IS NULL "
                "ORDER BY v.id",
                (product_id,),
            )
            vcols = [d[0] for d in cur.description]
            variants = []
            for vrow in cur.fetchall():
                v = dict(zip(vcols, vrow))
                cur.execute(
                    "SELECT id, code, symbology, is_primary, label, status "
                    "FROM barcodes WHERE variant_id = %s "
                    "ORDER BY is_primary DESC, id",
                    (v["id"],),
                )
                bcols = [d[0] for d in cur.description]
                barcodes = [dict(zip(bcols, brow)) for brow in cur.fetchall()]
                cur.execute(
                    "SELECT id, code, kind, label FROM product_alt_codes "
                    "WHERE variant_id = %s ORDER BY id",
                    (v["id"],),
                )
                acols = [d[0] for d in cur.description]
                alt_codes = [dict(zip(acols, arow)) for arow in cur.fetchall()]
                qty_on_hand = _num(v["qty_on_hand"]) or 0.0
                qty_reserved = _num(v["qty_reserved"]) or 0.0
                variants.append({
                    "id": v["id"],
                    "sku": v["sku"],
                    "retail_price": _num(v["retail_price"]),
                    "cost_price": _num(v["cost_price"]),
                    "min_price": _num(v["min_price"]),
                    "is_package": v["is_package"],
                    "pack_qty": v["pack_qty"],
                    "shelf_location": v["shelf_location"],
                    "reorder_point": _num(v["reorder_point"]),
                    "is_active": v["is_active"],
                    "uom": {
                        "code": v["uom_code"],
                        "name": v["uom_name"],
                        "decimals": v["uom_decimals"],
                    },
                    "qty_on_hand": qty_on_hand,
                    "qty_reserved": qty_reserved,
                    "available": qty_on_hand - qty_reserved,
                    "barcodes": barcodes,
                    "alt_codes": alt_codes,
                })

            cur.execute(
                "SELECT id, url, alt_text, sort_order, is_primary "
                "FROM product_images WHERE product_id = %s "
                "ORDER BY is_primary DESC, sort_order, id",
                (product_id,),
            )
            icols = [d[0] for d in cur.description]
            images = [dict(zip(icols, irow)) for irow in cur.fetchall()]

        return ok({
            "id": p["id"],
            "name": p["name"],
            "description": p["description"],
            "tax_rate": _num(p["tax_rate"]),
            "is_sample_data": p["is_sample_data"],
            "is_active": p["is_active"],
            "is_archived": p["deleted_at"] is not None,
            "created_at": _dt(p["created_at"]),
            "updated_at": _dt(p["updated_at"]),
            "category": {
                "id": p["category_id"],
                "name": p["category_name"],
                "slug": p["category_slug"],
            },
            "brand": (
                {
                    "id": p["brand_id"],
                    "name": p["brand_name"],
                    "country": p["brand_country"],
                }
                if p["brand_id"]
                else None
            ),
            "variants": variants,
            "images": images,
        })
    except Exception as e:
        _log("detail FAILED {}".format(e))
        return fail(e)


# --------------------------------------------------------------------------
# CREATE
# --------------------------------------------------------------------------

def _parse_alt_codes(value):
    """Normalize an alternative-codes payload into a list of dicts.

    Accepts a list of {code, kind, label} objects or plain code strings.
    Raises _ValidationError on malformed input.
    """
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise _ValidationError("alt_codes must be a list")
    result = []
    seen = set()
    for item in value:
        if isinstance(item, str):
            item = {"code": item}
        if not isinstance(item, dict):
            raise _ValidationError("each alt_code must be an object")
        code = _clean_str(item.get("code"))
        if not code:
            raise _ValidationError("alt_code code is required")
        if len(code) > 64:
            raise _ValidationError("alt_code code is too long (max 64)")
        key = code.upper()
        if key in seen:
            raise _ValidationError("duplicate alt_code: {}".format(code))
        seen.add(key)
        kind = _clean_str(item.get("kind")) or "internal"
        if kind not in ("manufacturer", "supplier", "internal"):
            raise _ValidationError(
                "alt_code kind must be manufacturer, supplier or internal"
            )
        label = _clean_str(item.get("label"))
        result.append({"code": code, "kind": kind, "label": label})
    return result


def _create(conn, data):
    name = _clean_str(data.get("name"))
    if not name:
        return fail("name is required")
    category_id = _to_int(data.get("category_id"))
    if not category_id:
        return fail("category_id is required")
    sku = _clean_str(data.get("sku"))
    if not sku:
        return fail("sku is required")
    uom_id = _to_int(data.get("uom_id"))
    if not uom_id:
        return fail("uom_id is required")
    retail_price = _to_decimal(data.get("retail_price"))
    if retail_price is None or retail_price < 0:
        return fail("retail_price must be a number >= 0")
    min_price = _to_decimal(data.get("min_price"))
    if min_price is not None and min_price < 0:
        return fail("min_price must be >= 0")
    if min_price is not None and retail_price < min_price:
        return fail("retail_price must be >= min_price")
    is_package = _to_bool(data.get("is_package"))
    pack_qty = _to_int(data.get("pack_qty")) or 1
    if pack_qty < 1:
        return fail("pack_qty must be >= 1")
    try:
        alt_codes = _parse_alt_codes(data.get("alt_codes"))
    except _ValidationError as e:
        return fail(str(e))

    description = _clean_str(data.get("description"))
    brand_id = _to_int(data.get("brand_id"))
    tax_rate = _to_decimal(data.get("tax_rate"))
    if tax_rate is None:
        tax_rate = Decimal("22.00")
    if tax_rate < 0 or tax_rate > 100:
        return fail("tax_rate must be between 0 and 100")
    cost_price = _to_decimal(data.get("cost_price"))
    if cost_price is None:
        cost_price = Decimal("0")
    if cost_price < 0:
        return fail("cost_price must be >= 0")
    reorder_point = _to_decimal(data.get("reorder_point")) or Decimal("0")
    if reorder_point < 0:
        return fail("reorder_point must be >= 0")
    shelf_location = _clean_str(data.get("shelf_location"))
    image_url = _clean_str(data.get("image_url"))
    barcode = _clean_str(data.get("barcode"))
    symbology = _clean_str(data.get("symbology")) or "EAN13"
    if symbology not in VALID_SYMBOLGIES:
        return fail("symbology must be one of {}".format(", ".join(sorted(VALID_SYMBOLGIES))))
    stock = _to_decimal(data.get("stock"))
    if stock is None:
        stock = Decimal("0")
    if stock < 0:
        return fail("stock must be >= 0")

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM product_categories "
                "WHERE id = %s AND deleted_at IS NULL",
                (category_id,),
            )
            if not cur.fetchone():
                raise _ValidationError("category not found")

            cur.execute(
                "SELECT id FROM units_of_measure WHERE id = %s AND is_active",
                (uom_id,),
            )
            if not cur.fetchone():
                raise _ValidationError("unit of measure not found")

            if brand_id:
                cur.execute(
                    "SELECT id FROM brands WHERE id = %s AND deleted_at IS NULL",
                    (brand_id,),
                )
                if not cur.fetchone():
                    raise _ValidationError("brand not found")

            cur.execute(
                "SELECT id FROM product_variants "
                "WHERE sku = %s AND deleted_at IS NULL",
                (sku,),
            )
            if cur.fetchone():
                raise _ValidationError("SKU already exists")

            if barcode:
                cur.execute("SELECT id FROM barcodes WHERE code = %s", (barcode,))
                if cur.fetchone():
                    raise _ValidationError("barcode already exists")

            cur.execute("SELECT id FROM warehouses WHERE code = 'STORE'")
            wrow = cur.fetchone()
            warehouse_id = wrow[0] if wrow else None

            cur.execute(
                "INSERT INTO products (name, description, category_id, brand_id, "
                "tax_rate) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                (name, description, category_id, brand_id, tax_rate),
            )
            product_id = cur.fetchone()[0]

            cur.execute(
                "INSERT INTO product_variants (product_id, sku, uom_id, cost_price, "
                "retail_price, min_price, is_package, pack_qty, reorder_point, "
                "shelf_location) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
                (product_id, sku, uom_id, cost_price, retail_price, min_price,
                 is_package, pack_qty, reorder_point, shelf_location),
            )
            variant_id = cur.fetchone()[0]

            if image_url:
                cur.execute(
                    "INSERT INTO product_images (product_id, url, alt_text, "
                    "sort_order, is_primary) VALUES (%s, %s, %s, 0, TRUE)",
                    (product_id, image_url, name),
                )

            if barcode:
                cur.execute(
                    "INSERT INTO barcodes (variant_id, code, symbology, is_primary, "
                    "status) VALUES (%s, %s, %s, TRUE, 'active')",
                    (variant_id, barcode, symbology),
                )

            for alt in alt_codes:
                cur.execute(
                    "SELECT id FROM product_alt_codes WHERE code = %s",
                    (alt["code"],),
                )
                if cur.fetchone():
                    raise _ValidationError(
                        "alt_code already exists: {}".format(alt["code"])
                    )
                cur.execute(
                    "INSERT INTO product_alt_codes (variant_id, code, kind, label) "
                    "VALUES (%s, %s, %s, %s)",
                    (variant_id, alt["code"], alt["kind"], alt["label"]),
                )

            if warehouse_id is not None and stock > 0:
                cur.execute(
                    "INSERT INTO inventory (warehouse_id, variant_id, qty_on_hand) "
                    "VALUES (%s, %s, %s) "
                    "ON CONFLICT (warehouse_id, variant_id) DO NOTHING",
                    (warehouse_id, variant_id, stock),
                )
                cur.execute(
                    "INSERT INTO inventory_movements (warehouse_id, variant_id, "
                    "movement_type, qty, unit_cost, note) "
                    "VALUES (%s, %s, 'adjustment', %s, %s, %s)",
                    (warehouse_id, variant_id, stock, cost_price,
                     "Opening stock balance (product creation)"),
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
        _log("create FAILED {}".format(e))
        return fail(e)

    _log("created product {} (variant {})".format(product_id, variant_id))
    return _get_detail(conn, product_id)


# --------------------------------------------------------------------------
# UPDATE
# --------------------------------------------------------------------------

def _update(conn, args, data):
    product_id = _resolve_product_id(args, data)
    if not product_id:
        return fail("id is required")

    # Restore (un-archive) branch.
    if _to_bool(data.get("restore")):
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE products SET deleted_at = NULL WHERE id = %s RETURNING id",
                    (product_id,),
                )
                if not cur.fetchone():
                    return fail("product not found")
            conn.commit()
        except Exception as e:
            try:
                conn.rollback()
            except Exception:
                pass
            _log("restore FAILED {}".format(e))
            return fail(e)
        _log("restored product {}".format(product_id))
        return _get_detail(conn, product_id)

    # Collect product-field updates.
    product_sets = []
    product_params = []
    if "name" in data:
        name = _clean_str(data.get("name"))
        if not name:
            return fail("name cannot be empty")
        product_sets.append("name = %s")
        product_params.append(name)
    if "description" in data:
        product_sets.append("description = %s")
        product_params.append(_clean_str(data.get("description")))
    if "category_id" in data:
        category_id = _to_int(data.get("category_id"))
        if not category_id:
            return fail("category_id must be an integer")
        product_sets.append("category_id = %s")
        product_params.append(category_id)
    if "brand_id" in data:
        product_sets.append("brand_id = %s")
        product_params.append(_to_int(data.get("brand_id")))
    if "tax_rate" in data:
        tax_rate = _to_decimal(data.get("tax_rate"))
        if tax_rate is None or tax_rate < 0 or tax_rate > 100:
            return fail("tax_rate must be between 0 and 100")
        product_sets.append("tax_rate = %s")
        product_params.append(tax_rate)
    if "is_active" in data:
        product_sets.append("is_active = %s")
        product_params.append(_to_bool(data.get("is_active")))

    # Collect variant-field updates.
    variant_sets = []
    variant_params = []
    if "sku" in data:
        sku = _clean_str(data.get("sku"))
        if not sku:
            return fail("sku cannot be empty")
        variant_sets.append("sku = %s")
        variant_params.append(sku)
    if "uom_id" in data:
        uom_id = _to_int(data.get("uom_id"))
        if not uom_id:
            return fail("uom_id must be an integer")
        variant_sets.append("uom_id = %s")
        variant_params.append(uom_id)
    if "retail_price" in data:
        retail_price = _to_decimal(data.get("retail_price"))
        if retail_price is None or retail_price < 0:
            return fail("retail_price must be >= 0")
        variant_sets.append("retail_price = %s")
        variant_params.append(retail_price)
    if "cost_price" in data:
        cost_price = _to_decimal(data.get("cost_price"))
        if cost_price is None or cost_price < 0:
            return fail("cost_price must be >= 0")
        variant_sets.append("cost_price = %s")
        variant_params.append(cost_price)
    if "min_price" in data:
        min_price = _to_decimal(data.get("min_price"))
        if min_price is not None and min_price < 0:
            return fail("min_price must be >= 0")
        variant_sets.append("min_price = %s")
        variant_params.append(min_price)
    if "is_package" in data:
        variant_sets.append("is_package = %s")
        variant_params.append(_to_bool(data.get("is_package")))
    if "pack_qty" in data:
        pack_qty = _to_int(data.get("pack_qty")) or 1
        if pack_qty < 1:
            return fail("pack_qty must be >= 1")
        variant_sets.append("pack_qty = %s")
        variant_params.append(pack_qty)
    if "reorder_point" in data:
        reorder_point = _to_decimal(data.get("reorder_point"))
        if reorder_point is None or reorder_point < 0:
            return fail("reorder_point must be >= 0")
        variant_sets.append("reorder_point = %s")
        variant_params.append(reorder_point)
    if "shelf_location" in data:
        variant_sets.append("shelf_location = %s")
        variant_params.append(_clean_str(data.get("shelf_location")))

    if not product_sets and not variant_sets and "image_url" not in data \
            and "barcode" not in data and "alt_codes" not in data:
        return fail("no updatable fields provided")

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM products WHERE id = %s", (product_id,)
            )
            if not cur.fetchone():
                raise _ValidationError("product not found")

            cur.execute(
                "SELECT id FROM product_variants "
                "WHERE product_id = %s AND deleted_at IS NULL "
                "ORDER BY id ASC LIMIT 1",
                (product_id,),
            )
            vrow = cur.fetchone()
            variant_id = vrow[0] if vrow else None

            # Validate foreign keys referenced by the update.
            if "category_id" in data:
                cur.execute(
                    "SELECT id FROM product_categories "
                    "WHERE id = %s AND deleted_at IS NULL",
                    (_to_int(data.get("category_id")),),
                )
                if not cur.fetchone():
                    raise _ValidationError("category not found")
            if data.get("brand_id") not in (None, ""):
                cur.execute(
                    "SELECT id FROM brands WHERE id = %s AND deleted_at IS NULL",
                    (_to_int(data.get("brand_id")),),
                )
                if not cur.fetchone():
                    raise _ValidationError("brand not found")
            if "uom_id" in data:
                cur.execute(
                    "SELECT id FROM units_of_measure WHERE id = %s AND is_active",
                    (_to_int(data.get("uom_id")),),
                )
                if not cur.fetchone():
                    raise _ValidationError("unit of measure not found")
            if "sku" in data and variant_id is not None:
                cur.execute(
                    "SELECT id FROM product_variants "
                    "WHERE sku = %s AND deleted_at IS NULL AND id != %s",
                    (_clean_str(data.get("sku")), variant_id),
                )
                if cur.fetchone():
                    raise _ValidationError("SKU already exists")

            # Cross-validate min vs retail against stored values when only one
            # side of the pair is being changed.
            if variant_id is not None and ("min_price" in data or "retail_price" in data):
                cur.execute(
                    "SELECT retail_price, min_price FROM product_variants "
                    "WHERE id = %s",
                    (variant_id,),
                )
                vcur = cur.fetchone()
                cur_retail = _num(vcur[0])
                cur_min = _num(vcur[1])
                new_retail = _num(data.get("retail_price")) if "retail_price" in data else cur_retail
                new_min = _num(data.get("min_price")) if "min_price" in data else cur_min
                if new_min is not None and new_retail is not None and new_retail < new_min:
                    raise _ValidationError("retail_price must be >= min_price")

            if product_sets:
                product_params.append(product_id)
                cur.execute(
                    "UPDATE products SET " + ", ".join(product_sets)
                    + " WHERE id = %s",
                    product_params,
                )
            if variant_sets and variant_id is not None:
                variant_params.append(variant_id)
                cur.execute(
                    "UPDATE product_variants SET " + ", ".join(variant_sets)
                    + " WHERE id = %s",
                    variant_params,
                )

            # Replace primary image when image_url is provided.
            if "image_url" in data:
                image_url = _clean_str(data.get("image_url"))
                if image_url:
                    cur.execute(
                        "UPDATE product_images SET url = %s "
                        "WHERE product_id = %s AND is_primary = TRUE",
                        (image_url, product_id),
                    )
                    if cur.rowcount == 0:
                        cur.execute(
                            "INSERT INTO product_images (product_id, url, alt_text, "
                            "sort_order, is_primary) VALUES (%s, %s, %s, 0, TRUE)",
                            (product_id, image_url, _clean_str(data.get("name"))),
                        )

            # Replace primary barcode when barcode is provided.
            if "barcode" in data and variant_id is not None:
                barcode = _clean_str(data.get("barcode"))
                if barcode:
                    cur.execute(
                        "SELECT variant_id FROM barcodes WHERE code = %s", (barcode,)
                    )
                    existing = cur.fetchone()
                    if existing and existing[0] != variant_id:
                        raise _ValidationError("barcode already exists")
                    if not existing:
                        cur.execute(
                            "UPDATE barcodes SET code = %s "
                            "WHERE variant_id = %s AND is_primary = TRUE",
                            (barcode, variant_id),
                        )
                        if cur.rowcount == 0:
                            cur.execute(
                                "INSERT INTO barcodes (variant_id, code, symbology, "
                                "is_primary, status) "
                                "VALUES (%s, %s, 'EAN13', TRUE, 'active')",
                                (variant_id, barcode),
                            )

            # Replace alternative codes when alt_codes is provided.
            if "alt_codes" in data and variant_id is not None:
                alts = _parse_alt_codes(data.get("alt_codes"))
                cur.execute(
                    "SELECT code FROM product_alt_codes WHERE variant_id = %s",
                    (variant_id,),
                )
                existing_alts = {r[0] for r in cur.fetchall()}
                wanted = {a["code"] for a in alts}
                for code in existing_alts - wanted:
                    cur.execute(
                        "DELETE FROM product_alt_codes "
                        "WHERE variant_id = %s AND code = %s",
                        (variant_id, code),
                    )
                for alt in alts:
                    if alt["code"] in existing_alts:
                        cur.execute(
                            "UPDATE product_alt_codes SET kind = %s, label = %s "
                            "WHERE variant_id = %s AND code = %s",
                            (alt["kind"], alt["label"], variant_id, alt["code"]),
                        )
                    else:
                        cur.execute(
                            "SELECT id FROM product_alt_codes WHERE code = %s",
                            (alt["code"],),
                        )
                        if cur.fetchone():
                            raise _ValidationError(
                                "alt_code already exists: {}".format(alt["code"])
                            )
                        cur.execute(
                            "INSERT INTO product_alt_codes (variant_id, code, "
                            "kind, label) VALUES (%s, %s, %s, %s)",
                            (variant_id, alt["code"], alt["kind"], alt["label"]),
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

    _log("updated product {}".format(product_id))
    return _get_detail(conn, product_id)


# --------------------------------------------------------------------------
# ARCHIVE (soft delete)
# --------------------------------------------------------------------------

def _archive(conn, args, data):
    product_id = _resolve_product_id(args, data)
    if not product_id:
        return fail("id is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE products SET deleted_at = now() "
                "WHERE id = %s AND deleted_at IS NULL RETURNING id",
                (product_id,),
            )
            if not cur.fetchone():
                return fail("product not found or already archived")
        conn.commit()
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        _log("archive FAILED {}".format(e))
        return fail(e)
    _log("archived product {}".format(product_id))
    return ok({"id": product_id, "archived": True})


# --------------------------------------------------------------------------
# ENTRY POINT
# --------------------------------------------------------------------------

def main(args, ctx=None):
    if not isinstance(args, dict):
        return fail("args must be a JSON object")
    if not ctx or not hasattr(ctx, "POSTGRESQL"):
        return fail("Database not configured")

    data = request_data(args)
    method = request_method(args)
    conn = ctx.POSTGRESQL

    if method == "GET":
        product_id = _resolve_product_id(args, data)
        if product_id:
            return _get_detail(conn, product_id)
        return _list(conn, data)
    if method == "POST":
        return _create(conn, data)
    if method == "PUT":
        return _update(conn, args, data)
    if method == "DELETE":
        return _archive(conn, args, data)
    return fail("Method not allowed: {}".format(method))