"""
v1/suppliers — supplier management API.

Public action. One endpoint, branched on __ow_method:

  GET    /api/my/v1/suppliers             list (search, filter, paginate)
  GET    /api/my/v1/suppliers?id=<id>     supplier detail
  POST   /api/my/v1/suppliers             create supplier (+ contacts, addresses)
  PUT    /api/my/v1/suppliers             update supplier (or restore when restore=true)
  DELETE /api/my/v1/suppliers             archive supplier (soft delete, sets deleted_at)

List query parameters:
  q                 search name / code / email / phone / VAT number
  is_active         true | false  (filter by active flag)
  include_archived  true -> include archived (soft-deleted) suppliers
  sort              name | code | created | purchased   (default name)
  order             asc | desc                           (default asc)
  page              1-based page number                  (default 1)
  per_page          page size, 1..100                    (default 20)

Detail payload includes contact information, addresses, purchase history
(recent purchase orders and goods receipts), supplied-product associations
(derived from purchase-order lines), total purchased and supplier notes.

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json
import re
from decimal import Decimal, InvalidOperation

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

ADDRESS_TYPES = ("billing", "shipping", "physical", "legal")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
CODE_RE = re.compile(r"^[A-Za-z0-9_-]{2,32}$")

SORT_COLUMNS = {
    "name": "s.name",
    "code": "s.code",
    "created": "s.created_at",
    "purchased": "st.total_purchased",
}


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/suppliers] {}".format(message), flush=True)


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
    """TIMESTAMPTZ/DATE -> ISO-8601 string for JSON."""
    if value is None:
        return None
    return value.isoformat()


def _resolve_supplier_id(args, data):
    """Item id from body/query first, __ow_path as fallback (contract item ids)."""
    for key in ("id", "supplier_id"):
        sid = _to_int(data.get(key))
        if sid:
            return sid
    raw_path = str(args.get("__ow_path") or args.get("path") or "").strip("/")
    if raw_path:
        parts = [p for p in raw_path.split("/") if p]
        if "suppliers" in parts:
            i = parts.index("suppliers")
            if i + 1 < len(parts):
                return _to_int(parts[i + 1])
        if parts:
            return _to_int(parts[-1])
    return None


# --------------------------------------------------------------------------
# PAYLOAD PARSING (server-side validation of nested collections)
# --------------------------------------------------------------------------

def _parse_contacts(value):
    """Normalize a contacts payload into a list of dicts.

    Only the first contact flagged is_primary keeps the flag, so a supplier
    never ends up with two primary contacts.
    """
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise _ValidationError("contacts must be a list")
    result = []
    seen_primary = False
    for item in value:
        if not isinstance(item, dict):
            raise _ValidationError("each contact must be an object")
        name = _clean_str(item.get("name"))
        if not name:
            raise _ValidationError("contact name is required")
        if len(name) > 200:
            raise _ValidationError("contact name is too long (max 200)")
        role = _clean_str(item.get("role"))
        if role and len(role) > 100:
            raise _ValidationError("contact role is too long (max 100)")
        email = _clean_str(item.get("email"))
        if email and not EMAIL_RE.match(email):
            raise _ValidationError("contact email is not valid: {}".format(email))
        phone = _clean_str(item.get("phone"))
        if phone and len(phone) > 32:
            raise _ValidationError("contact phone is too long (max 32)")
        is_primary = _to_bool(item.get("is_primary"))
        if is_primary and seen_primary:
            is_primary = False
        seen_primary = seen_primary or is_primary
        result.append({
            "name": name,
            "role": role,
            "email": email,
            "phone": phone,
            "is_primary": is_primary,
        })
    return result


def _parse_addresses(value):
    """Normalize an addresses payload into a list of dicts."""
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise _ValidationError("addresses must be a list")
    result = []
    seen_primary = False
    for item in value:
        if not isinstance(item, dict):
            raise _ValidationError("each address must be an object")
        address_type = _clean_str(item.get("address_type")) or "billing"
        if address_type not in ADDRESS_TYPES:
            raise _ValidationError(
                "address_type must be one of {}".format(", ".join(ADDRESS_TYPES))
            )
        line1 = _clean_str(item.get("line1"))
        if not line1:
            raise _ValidationError("address line1 is required")
        if len(line1) > 200:
            raise _ValidationError("address line1 is too long (max 200)")
        line2 = _clean_str(item.get("line2"))
        if line2 and len(line2) > 200:
            raise _ValidationError("address line2 is too long (max 200)")
        city = _clean_str(item.get("city"))
        if not city:
            raise _ValidationError("address city is required")
        if len(city) > 100:
            raise _ValidationError("address city is too long (max 100)")
        postal_code = _clean_str(item.get("postal_code"))
        if not postal_code:
            raise _ValidationError("address postal_code is required")
        if len(postal_code) > 16:
            raise _ValidationError("address postal_code is too long (max 16)")
        country = _clean_str(item.get("country")) or "IT"
        if len(country) > 64:
            raise _ValidationError("address country is too long (max 64)")
        is_primary = _to_bool(item.get("is_primary"))
        if is_primary and seen_primary:
            is_primary = False
        seen_primary = seen_primary or is_primary
        result.append({
            "address_type": address_type,
            "line1": line1,
            "line2": line2,
            "city": city,
            "postal_code": postal_code,
            "country": country,
            "is_primary": is_primary,
        })
    return result


def _insert_contacts(cur, supplier_id, contacts):
    for c in contacts:
        cur.execute(
            "INSERT INTO contacts (supplier_id, name, role, email, phone, "
            "is_primary) VALUES (%s, %s, %s, %s, %s, %s)",
            (supplier_id, c["name"], c["role"], c["email"], c["phone"],
             c["is_primary"]),
        )


def _insert_addresses(cur, supplier_id, addresses):
    for a in addresses:
        cur.execute(
            "INSERT INTO addresses (supplier_id, address_type, line1, line2, "
            "city, postal_code, country, is_primary) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            (supplier_id, a["address_type"], a["line1"], a["line2"], a["city"],
             a["postal_code"], a["country"], a["is_primary"]),
        )


def _fetch_contacts(cur, supplier_id):
    cur.execute(
        "SELECT id, name, role, email, phone, is_primary FROM contacts "
        "WHERE supplier_id = %s ORDER BY is_primary DESC, id ASC",
        (supplier_id,),
    )
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def _fetch_addresses(cur, supplier_id):
    cur.execute(
        "SELECT id, address_type, line1, line2, city, postal_code, country, "
        "is_primary FROM addresses WHERE supplier_id = %s "
        "ORDER BY is_primary DESC, address_type ASC, id ASC",
        (supplier_id,),
    )
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def _next_code(cur, prefix):
    """Generate the next SUP-NNNN code, skipping codes still in use."""
    cur.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM suppliers")
    n = cur.fetchone()[0]
    while True:
        code = "{}-{:04d}".format(prefix, n)
        cur.execute(
            "SELECT 1 FROM suppliers WHERE code = %s AND deleted_at IS NULL",
            (code,),
        )
        if not cur.fetchone():
            return code
        n += 1


# --------------------------------------------------------------------------
# FIELD VALIDATION (shared by create and update)
# --------------------------------------------------------------------------

def _validate_fields(data, *, require_name):
    """Validate/normalize supplier fields. Returns a dict of column values.

    Keys absent from the payload are simply not present in the result, so
    update can distinguish 'not provided' from 'explicitly cleared'.
    """
    fields = {}

    if "name" in data or require_name:
        name = _clean_str(data.get("name"))
        if not name:
            raise _ValidationError("name is required")
        if len(name) > 200:
            raise _ValidationError("name is too long (max 200)")
        fields["name"] = name

    if "vat_number" in data:
        vat = _clean_str(data.get("vat_number"))
        if vat and len(vat) > 32:
            raise _ValidationError("vat_number is too long (max 32)")
        fields["vat_number"] = vat

    if "email" in data:
        email = _clean_str(data.get("email"))
        if email and not EMAIL_RE.match(email):
            raise _ValidationError("email is not valid: {}".format(email))
        fields["email"] = email

    if "phone" in data:
        phone = _clean_str(data.get("phone"))
        if phone and len(phone) > 32:
            raise _ValidationError("phone is too long (max 32)")
        fields["phone"] = phone

    if "payment_terms" in data:
        terms = _clean_str(data.get("payment_terms"))
        if terms and len(terms) > 100:
            raise _ValidationError("payment_terms is too long (max 100)")
        fields["payment_terms"] = terms

    if "lead_time_days" in data:
        lead = _to_int(data.get("lead_time_days"))
        if lead is not None and lead < 0:
            raise _ValidationError("lead_time_days must be >= 0")
        fields["lead_time_days"] = lead

    if "notes" in data:
        notes = _clean_str(data.get("notes"))
        if notes and len(notes) > 2000:
            raise _ValidationError("notes is too long (max 2000)")
        fields["notes"] = notes

    if "is_active" in data:
        fields["is_active"] = _to_bool(data.get("is_active"))

    return fields


# --------------------------------------------------------------------------
# LIST
# --------------------------------------------------------------------------

_STATS_LATERAL = """
LEFT JOIN LATERAL (
    SELECT COUNT(*) FILTER (WHERE po.status <> 'cancelled') AS po_count,
           COALESCE(SUM(po.total) FILTER (WHERE po.status <> 'cancelled'), 0)
               AS total_purchased
    FROM purchase_orders po
    WHERE po.supplier_id = s.id
) st ON TRUE
LEFT JOIN LATERAL (
    SELECT COUNT(DISTINCT poi.variant_id) AS product_count
    FROM purchase_order_items poi
    JOIN purchase_orders po2 ON po2.id = poi.po_id
    WHERE po2.supplier_id = s.id AND po2.status <> 'cancelled'
) pc ON TRUE
"""


def _list(conn, data):
    conditions = []
    params = []
    if not _to_bool(data.get("include_archived")):
        conditions.append("s.deleted_at IS NULL")
    q = _clean_str(data.get("q"))
    if q:
        conditions.append(
            "(s.name ILIKE %s OR s.code ILIKE %s OR s.email ILIKE %s "
            "OR s.phone ILIKE %s OR s.vat_number ILIKE %s)"
        )
        like = "%" + q + "%"
        params.extend([like, like, like, like, like])
    if "is_active" in data:
        conditions.append("s.is_active = %s")
        params.append(_to_bool(data.get("is_active")))

    where = " AND ".join(conditions) if conditions else "TRUE"
    sort = SORT_COLUMNS.get(_clean_str(data.get("sort")) or "name", "s.name")
    order = "DESC" if (_clean_str(data.get("order")) or "asc").lower() == "desc" else "ASC"

    page = _to_int(data.get("page")) or 1
    per_page = _to_int(data.get("per_page")) or 20
    page = max(1, page)
    per_page = max(1, min(per_page, 100))
    offset = (page - 1) * per_page

    from_sql = "FROM suppliers s " + _STATS_LATERAL

    try:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) " + from_sql + " WHERE " + where, params)
            total = cur.fetchone()[0]

            cur.execute(
                "SELECT s.id, s.code, s.name, s.email, s.phone, s.vat_number, "
                "s.payment_terms, s.lead_time_days, s.notes, s.is_active, "
                "s.created_at, s.updated_at, s.deleted_at, "
                "st.po_count, st.total_purchased, pc.product_count "
                + from_sql
                + " WHERE " + where
                + " ORDER BY " + sort + " " + order + " NULLS LAST"
                + " LIMIT %s OFFSET %s",
                params + [per_page, offset],
            )
            cols = [d[0] for d in cur.description]
            rows = cur.fetchall()
        items = []
        for row in rows:
            r = dict(zip(cols, row))
            items.append({
                "id": r["id"],
                "code": r["code"],
                "name": r["name"],
                "email": r["email"],
                "phone": r["phone"],
                "vat_number": r["vat_number"],
                "payment_terms": r["payment_terms"],
                "lead_time_days": r["lead_time_days"],
                "notes": r["notes"],
                "is_active": r["is_active"],
                "is_archived": r["deleted_at"] is not None,
                "po_count": r["po_count"],
                "total_purchased": _num(r["total_purchased"]),
                "product_count": r["product_count"],
                "created_at": _dt(r["created_at"]),
                "updated_at": _dt(r["updated_at"]),
            })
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

def _get_detail(conn, supplier_id):
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT s.id, s.code, s.name, s.email, s.phone, s.vat_number, "
                "s.payment_terms, s.lead_time_days, s.notes, s.is_active, "
                "s.created_at, s.updated_at, s.deleted_at "
                "FROM suppliers s WHERE s.id = %s",
                (supplier_id,),
            )
            cols = [d[0] for d in cur.description]
            row = cur.fetchone()
            if not row:
                raise _ValidationError("supplier not found")
            supplier = dict(zip(cols, row))

            contacts = _fetch_contacts(cur, supplier_id)
            addresses = _fetch_addresses(cur, supplier_id)

            cur.execute(
                "SELECT "
                " (SELECT COUNT(*) FROM purchase_orders po "
                "   WHERE po.supplier_id = %s AND po.status <> 'cancelled') "
                "   AS po_count, "
                " (SELECT COALESCE(SUM(po.total), 0) FROM purchase_orders po "
                "   WHERE po.supplier_id = %s AND po.status <> 'cancelled') "
                "   AS total_purchased, "
                " (SELECT COUNT(*) FROM purchase_orders po "
                "   WHERE po.supplier_id = %s "
                "   AND po.status IN ('draft','ordered','partial')) AS open_pos, "
                " (SELECT COUNT(DISTINCT poi.variant_id) "
                "   FROM purchase_order_items poi "
                "   JOIN purchase_orders po2 ON po2.id = poi.po_id "
                "   WHERE po2.supplier_id = %s "
                "   AND po2.status <> 'cancelled') AS product_count",
                (supplier_id, supplier_id, supplier_id, supplier_id),
            )
            stat_cols = [d[0] for d in cur.description]
            stat_row = dict(zip(stat_cols, cur.fetchone()))

            cur.execute(
                "SELECT po.id, po.number, po.ordered_at, po.expected_date, "
                "po.status, po.subtotal, po.tax_total, "
                "po.total, "
                " (SELECT COUNT(*) FROM purchase_order_items pi "
                "   WHERE pi.po_id = po.id) AS item_count "
                "FROM purchase_orders po WHERE po.supplier_id = %s "
                "ORDER BY po.ordered_at DESC, po.id DESC LIMIT 20",
                (supplier_id,),
            )
            po_cols = [d[0] for d in cur.description]
            recent_pos = []
            for prow in cur.fetchall():
                p = dict(zip(po_cols, prow))
                recent_pos.append({
                    "id": p["id"],
                    "number": p["number"],
                    "ordered_at": _dt(p["ordered_at"]),
                    "expected_date": _dt(p["expected_date"]),
                    "status": p["status"],
                    "subtotal": _num(p["subtotal"]),
                    "tax_total": _num(p["tax_total"]),
                    "total": _num(p["total"]),
                    "item_count": p["item_count"],
                })

            cur.execute(
                "SELECT gr.id, gr.number, gr.received_at, gr.status, "
                "gr.purchase_order_id, gr.note "
                "FROM goods_receipts gr WHERE gr.supplier_id = %s "
                "ORDER BY gr.received_at DESC, gr.id DESC LIMIT 10",
                (supplier_id,),
            )
            gr_cols = [d[0] for d in cur.description]
            receipts = []
            for grow in cur.fetchall():
                g = dict(zip(gr_cols, grow))
                receipts.append({
                    "id": g["id"],
                    "number": g["number"],
                    "received_at": _dt(g["received_at"]),
                    "status": g["status"],
                    "purchase_order_id": g["purchase_order_id"],
                    "note": g["note"],
                })

            cur.execute(
                "SELECT poi.variant_id, v.sku, p.id AS product_id, "
                "p.name AS product_name, "
                "COUNT(*) AS times_ordered, "
                "SUM(poi.qty_ordered) AS total_qty_ordered, "
                "SUM(poi.qty_received) AS total_qty_received, "
                "MAX(poi.unit_cost) AS latest_unit_cost, "
                "MAX(po.ordered_at) AS last_ordered_at "
                "FROM purchase_order_items poi "
                "JOIN purchase_orders po ON po.id = poi.po_id "
                "JOIN product_variants v ON v.id = poi.variant_id "
                "JOIN products p ON p.id = v.product_id "
                "WHERE po.supplier_id = %s AND po.status <> 'cancelled' "
                "GROUP BY poi.variant_id, v.sku, p.id, p.name "
                "ORDER BY total_qty_ordered DESC, p.name ASC",
                (supplier_id,),
            )
            prod_cols = [d[0] for d in cur.description]
            products = []
            for prw in cur.fetchall():
                pr = dict(zip(prod_cols, prw))
                products.append({
                    "variant_id": pr["variant_id"],
                    "product_id": pr["product_id"],
                    "product_name": pr["product_name"],
                    "sku": pr["sku"],
                    "times_ordered": pr["times_ordered"],
                    "total_qty_ordered": _num(pr["total_qty_ordered"]),
                    "total_qty_received": _num(pr["total_qty_received"]),
                    "latest_unit_cost": _num(pr["latest_unit_cost"]),
                    "last_ordered_at": _dt(pr["last_ordered_at"]),
                })

        data = {
            "id": supplier["id"],
            "code": supplier["code"],
            "name": supplier["name"],
            "email": supplier["email"],
            "phone": supplier["phone"],
            "vat_number": supplier["vat_number"],
            "payment_terms": supplier["payment_terms"],
            "lead_time_days": supplier["lead_time_days"],
            "notes": supplier["notes"],
            "is_active": supplier["is_active"],
            "is_archived": supplier["deleted_at"] is not None,
            "created_at": _dt(supplier["created_at"]),
            "updated_at": _dt(supplier["updated_at"]),
            "contacts": contacts,
            "addresses": addresses,
            "stats": {
                "po_count": stat_row["po_count"],
                "total_purchased": _num(stat_row["total_purchased"]),
                "open_pos": stat_row["open_pos"],
                "product_count": stat_row["product_count"],
            },
            "recent_pos": recent_pos,
            "receipts": receipts,
            "products": products,
        }
        return ok(data)
    except _ValidationError as e:
        return fail(str(e))
    except Exception as e:
        _log("detail FAILED {}".format(e))
        return fail(e)


# --------------------------------------------------------------------------
# CREATE
# --------------------------------------------------------------------------

def _create(conn, data):
    try:
        fields = _validate_fields(data, require_name=True)
        contacts = _parse_contacts(data.get("contacts"))
        addresses = _parse_addresses(data.get("addresses"))
    except _ValidationError as e:
        return fail(str(e))

    code = _clean_str(data.get("code"))
    if code and not CODE_RE.match(code):
        return fail("code must be 2-32 letters, digits, dashes or underscores")

    try:
        with conn.cursor() as cur:
            if code:
                cur.execute(
                    "SELECT id FROM suppliers WHERE code = %s "
                    "AND deleted_at IS NULL",
                    (code,),
                )
                if cur.fetchone():
                    raise _ValidationError(
                        "supplier code already exists: {}".format(code)
                    )
            else:
                code = _next_code(cur, "SUP")

            cur.execute(
                "INSERT INTO suppliers (code, name, vat_number, email, phone, "
                "payment_terms, lead_time_days, notes, is_active) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
                (
                    code,
                    fields["name"],
                    fields.get("vat_number"),
                    fields.get("email"),
                    fields.get("phone"),
                    fields.get("payment_terms"),
                    fields.get("lead_time_days"),
                    fields.get("notes"),
                    fields.get("is_active", True),
                ),
            )
            supplier_id = cur.fetchone()[0]

            _insert_contacts(cur, supplier_id, contacts)
            _insert_addresses(cur, supplier_id, addresses)

            conn.commit()
        _log("created supplier {} ({})".format(supplier_id, code))
        return ok({"id": supplier_id, "code": code})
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


# --------------------------------------------------------------------------
# UPDATE
# --------------------------------------------------------------------------

def _update(conn, args, data):
    supplier_id = _resolve_supplier_id(args, data)
    if not supplier_id:
        return fail("supplier id is required")

    restore = _to_bool(data.get("restore"))

    try:
        fields = _validate_fields(data, require_name=False)
        has_contacts = "contacts" in data
        has_addresses = "addresses" in data
        contacts = _parse_contacts(data.get("contacts")) if has_contacts else []
        addresses = _parse_addresses(data.get("addresses")) if has_addresses else []
    except _ValidationError as e:
        return fail(str(e))

    code = _clean_str(data.get("code"))
    if code and not CODE_RE.match(code):
        return fail("code must be 2-32 letters, digits, dashes or underscores")

    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, deleted_at FROM suppliers WHERE id = %s",
                (supplier_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("supplier not found")
            if row[1] is not None and not restore:
                raise _ValidationError(
                    "supplier is archived; send restore=true to unarchive"
                )

            if restore:
                cur.execute(
                    "UPDATE suppliers SET deleted_at = NULL WHERE id = %s",
                    (supplier_id,),
                )

            if code:
                cur.execute(
                    "SELECT id FROM suppliers WHERE code = %s "
                    "AND deleted_at IS NULL AND id <> %s",
                    (code, supplier_id),
                )
                if cur.fetchone():
                    raise _ValidationError(
                        "supplier code already exists: {}".format(code)
                    )
                fields["code"] = code

            if fields:
                assignments = ", ".join("{} = %s".format(col) for col in fields)
                cur.execute(
                    "UPDATE suppliers SET {} WHERE id = %s".format(assignments),
                    list(fields.values()) + [supplier_id],
                )

            if has_contacts:
                cur.execute("DELETE FROM contacts WHERE supplier_id = %s",
                            (supplier_id,))
                _insert_contacts(cur, supplier_id, contacts)

            if has_addresses:
                cur.execute("DELETE FROM addresses WHERE supplier_id = %s",
                            (supplier_id,))
                _insert_addresses(cur, supplier_id, addresses)

            conn.commit()
        _log("updated supplier {}".format(supplier_id))
        return ok({"id": supplier_id, "updated": True,
                   "restored": restore or None})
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


# --------------------------------------------------------------------------
# ARCHIVE (soft delete)
# --------------------------------------------------------------------------

def _archive(conn, args, data):
    supplier_id = _resolve_supplier_id(args, data)
    if not supplier_id:
        return fail("supplier id is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, deleted_at FROM suppliers WHERE id = %s",
                (supplier_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("supplier not found")
            if row[1] is not None:
                raise _ValidationError("supplier is already archived")
            cur.execute(
                "UPDATE suppliers SET deleted_at = now() WHERE id = %s",
                (supplier_id,),
            )
            conn.commit()
        _log("archived supplier {}".format(supplier_id))
        return ok({"archived": True, "id": supplier_id})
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
        _log("archive FAILED {}".format(e))
        return fail(e)


def main(args, ctx=None):
    if not isinstance(args, dict):
        return fail("args must be a JSON object")
    if not ctx or not hasattr(ctx, "POSTGRESQL"):
        return fail("Database not configured")

    data = request_data(args)
    method = request_method(args)
    conn = ctx.POSTGRESQL

    if method == "GET":
        supplier_id = _resolve_supplier_id(args, data)
        if supplier_id:
            return _get_detail(conn, supplier_id)
        return _list(conn, data)
    if method == "POST":
        return _create(conn, data)
    if method == "PUT":
        return _update(conn, args, data)
    if method == "DELETE":
        return _archive(conn, args, data)
    return fail("Method not allowed: {}".format(method))