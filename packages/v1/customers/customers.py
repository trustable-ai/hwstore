"""
v1/customers — customer management API.

Public action. One endpoint, branched on __ow_method:

  GET    /api/my/v1/customers             list (search, filter, paginate)
  GET    /api/my/v1/customers?id=<id>     customer detail
  POST   /api/my/v1/customers             create customer (+ contacts, addresses)
  PUT    /api/my/v1/customers             update customer (or restore when restore=true)
  DELETE /api/my/v1/customers             archive customer (soft delete, sets deleted_at)

List query parameters:
  q                 search name / code / email / phone / VAT number
  customer_type     retail | trade | contractor
  is_active         true | false  (filter by active flag)
  include_archived  true -> include archived (soft-deleted) customers
  sort              name | code | created | spent | balance   (default name)
  order             asc | desc                                  (default asc)
  page              1-based page number                         (default 1)
  per_page          page size, 1..100                           (default 20)

Detail payload includes contact information, billing/shipping addresses,
purchase history (recent sales), returns, total spending, balance and
available credit.

Response envelope (docs/backend-conventions.md §8):
  {"success": true, "data": {...}, "error": null}
Application errors return success=false with HTTP 200; the frontend keys on
the envelope, not the HTTP status.
"""

import json
import re
from decimal import Decimal, InvalidOperation

RESERVED_KEYS = {"body", "POSTGRES_URL", "__ow_method", "__ow_headers", "__ow_path"}

CUSTOMER_TYPES = ("retail", "trade", "contractor")
ADDRESS_TYPES = ("billing", "shipping", "physical", "legal")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
CODE_RE = re.compile(r"^[A-Za-z0-9_-]{2,32}$")

SORT_COLUMNS = {
    "name": "c.name",
    "code": "c.code",
    "created": "c.created_at",
    "spent": "st.total_spent",
    "balance": "c.balance",
}


class _ValidationError(Exception):
    pass


def _log(message):
    print("[v1/customers] {}".format(message), flush=True)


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


def _resolve_customer_id(args, data):
    """Item id from body/query first, __ow_path as fallback (contract item ids)."""
    for key in ("id", "customer_id"):
        cid = _to_int(data.get(key))
        if cid:
            return cid
    raw_path = str(args.get("__ow_path") or args.get("path") or "").strip("/")
    if raw_path:
        parts = [p for p in raw_path.split("/") if p]
        if "customers" in parts:
            i = parts.index("customers")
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

    Only the first contact flagged is_primary keeps the flag, so a customer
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


def _insert_contacts(cur, customer_id, contacts):
    for c in contacts:
        cur.execute(
            "INSERT INTO contacts (customer_id, name, role, email, phone, is_primary) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (customer_id, c["name"], c["role"], c["email"], c["phone"],
             c["is_primary"]),
        )


def _insert_addresses(cur, customer_id, addresses):
    for a in addresses:
        cur.execute(
            "INSERT INTO addresses (customer_id, address_type, line1, line2, city, "
            "postal_code, country, is_primary) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            (customer_id, a["address_type"], a["line1"], a["line2"], a["city"],
             a["postal_code"], a["country"], a["is_primary"]),
        )


def _fetch_contacts(cur, customer_id):
    cur.execute(
        "SELECT id, name, role, email, phone, is_primary FROM contacts "
        "WHERE customer_id = %s ORDER BY is_primary DESC, id ASC",
        (customer_id,),
    )
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def _fetch_addresses(cur, customer_id):
    cur.execute(
        "SELECT id, address_type, line1, line2, city, postal_code, country, "
        "is_primary FROM addresses WHERE customer_id = %s "
        "ORDER BY is_primary DESC, address_type ASC, id ASC",
        (customer_id,),
    )
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def _next_code(cur, prefix):
    """Generate the next CUS-NNNN code, skipping codes still in use."""
    cur.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM customers")
    n = cur.fetchone()[0]
    while True:
        code = "{}-{:04d}".format(prefix, n)
        cur.execute(
            "SELECT 1 FROM customers WHERE code = %s AND deleted_at IS NULL",
            (code,),
        )
        if not cur.fetchone():
            return code
        n += 1


# --------------------------------------------------------------------------
# FIELD VALIDATION (shared by create and update)
# --------------------------------------------------------------------------

def _validate_fields(data, *, require_name):
    """Validate/normalize customer fields. Returns a dict of column values.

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

    if "customer_type" in data:
        ctype = _clean_str(data.get("customer_type")) or "retail"
        if ctype not in CUSTOMER_TYPES:
            raise _ValidationError(
                "customer_type must be one of {}".format(
                    ", ".join(CUSTOMER_TYPES)
                )
            )
        fields["customer_type"] = ctype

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

    if "credit_limit" in data:
        credit = _to_decimal(data.get("credit_limit"))
        if credit is None:
            raise _ValidationError("credit_limit must be a number")
        if credit < 0:
            raise _ValidationError("credit_limit must be >= 0")
        fields["credit_limit"] = credit

    if "balance" in data:
        balance = _to_decimal(data.get("balance"))
        if balance is None:
            raise _ValidationError("balance must be a number")
        fields["balance"] = balance

    if "tax_rate_default" in data:
        tax = _to_decimal(data.get("tax_rate_default"))
        if tax is None:
            raise _ValidationError("tax_rate_default must be a number")
        if tax < 0 or tax > 100:
            raise _ValidationError("tax_rate_default must be between 0 and 100")
        fields["tax_rate_default"] = tax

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
    SELECT COUNT(*) FILTER (WHERE s.status = 'completed') AS sales_count,
           COALESCE(SUM(s.total) FILTER (WHERE s.status = 'completed'), 0)
               AS total_spent
    FROM sales s
    WHERE s.customer_id = c.id
) st ON TRUE
"""


def _list(conn, data):
    conditions = []
    params = []
    if not _to_bool(data.get("include_archived")):
        conditions.append("c.deleted_at IS NULL")
    q = _clean_str(data.get("q"))
    if q:
        conditions.append(
            "(c.name ILIKE %s OR c.code ILIKE %s OR c.email ILIKE %s "
            "OR c.phone ILIKE %s OR c.vat_number ILIKE %s)"
        )
        like = "%" + q + "%"
        params.extend([like, like, like, like, like])
    ctype = _clean_str(data.get("customer_type"))
    if ctype:
        if ctype not in CUSTOMER_TYPES:
            return fail(
                "customer_type must be one of {}".format(
                    ", ".join(CUSTOMER_TYPES)
                )
            )
        conditions.append("c.customer_type = %s")
        params.append(ctype)
    if "is_active" in data:
        conditions.append("c.is_active = %s")
        params.append(_to_bool(data.get("is_active")))

    where = " AND ".join(conditions) if conditions else "TRUE"
    sort = SORT_COLUMNS.get(_clean_str(data.get("sort")) or "name", "c.name")
    order = "DESC" if (_clean_str(data.get("order")) or "asc").lower() == "desc" else "ASC"

    page = _to_int(data.get("page")) or 1
    per_page = _to_int(data.get("per_page")) or 20
    page = max(1, page)
    per_page = max(1, min(per_page, 100))
    offset = (page - 1) * per_page

    from_sql = "FROM customers c " + _STATS_LATERAL

    try:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) " + from_sql + " WHERE " + where, params)
            total = cur.fetchone()[0]

            cur.execute(
                "SELECT c.id, c.code, c.name, c.customer_type, c.email, c.phone, "
                "c.vat_number, c.credit_limit, c.balance, c.tax_rate_default, "
                "c.notes, c.is_active, c.created_at, c.updated_at, c.deleted_at, "
                "st.sales_count, st.total_spent "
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
                "customer_type": r["customer_type"],
                "email": r["email"],
                "phone": r["phone"],
                "vat_number": r["vat_number"],
                "credit_limit": _num(r["credit_limit"]),
                "balance": _num(r["balance"]),
                "tax_rate_default": _num(r["tax_rate_default"]),
                "notes": r["notes"],
                "is_active": r["is_active"],
                "is_archived": r["deleted_at"] is not None,
                "sales_count": r["sales_count"],
                "total_spent": _num(r["total_spent"]),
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

def _get_detail(conn, customer_id):
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT c.id, c.code, c.name, c.customer_type, c.email, c.phone, "
                "c.vat_number, c.credit_limit, c.balance, c.tax_rate_default, "
                "c.notes, c.is_active, c.created_at, c.updated_at, c.deleted_at "
                "FROM customers c WHERE c.id = %s",
                (customer_id,),
            )
            cols = [d[0] for d in cur.description]
            row = cur.fetchone()
            if not row:
                raise _ValidationError("customer not found")
            customer = dict(zip(cols, row))

            contacts = _fetch_contacts(cur, customer_id)
            addresses = _fetch_addresses(cur, customer_id)

            cur.execute(
                "SELECT "
                " (SELECT COUNT(*) FROM sales s WHERE s.customer_id = %s "
                "   AND s.status = 'completed') AS sales_count, "
                " (SELECT COALESCE(SUM(s.total), 0) FROM sales s "
                "   WHERE s.customer_id = %s AND s.status = 'completed') "
                "   AS total_spent, "
                " (SELECT COUNT(*) FROM sale_returns r WHERE r.customer_id = %s "
                "   AND r.status IN ('approved','completed')) AS returns_count, "
                " (SELECT COALESCE(SUM(r.total), 0) FROM sale_returns r "
                "   WHERE r.customer_id = %s "
                "   AND r.status IN ('approved','completed')) AS returns_total",
                (customer_id, customer_id, customer_id, customer_id),
            )
            stat_cols = [d[0] for d in cur.description]
            stat_row = dict(zip(stat_cols, cur.fetchone()))

            cur.execute(
                "SELECT s.id, s.number, s.sold_at, s.status, s.subtotal, "
                "s.discount_total, s.tax_total, s.total, "
                " (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) "
                "   AS item_count "
                "FROM sales s WHERE s.customer_id = %s "
                "ORDER BY s.sold_at DESC, s.id DESC LIMIT 20",
                (customer_id,),
            )
            sale_cols = [d[0] for d in cur.description]
            recent_sales = []
            for srow in cur.fetchall():
                s = dict(zip(sale_cols, srow))
                recent_sales.append({
                    "id": s["id"],
                    "number": s["number"],
                    "sold_at": _dt(s["sold_at"]),
                    "status": s["status"],
                    "subtotal": _num(s["subtotal"]),
                    "discount_total": _num(s["discount_total"]),
                    "tax_total": _num(s["tax_total"]),
                    "total": _num(s["total"]),
                    "item_count": s["item_count"],
                })

        credit_limit = customer["credit_limit"]
        balance = customer["balance"]
        data = {
            "id": customer["id"],
            "code": customer["code"],
            "name": customer["name"],
            "customer_type": customer["customer_type"],
            "email": customer["email"],
            "phone": customer["phone"],
            "vat_number": customer["vat_number"],
            "credit_limit": _num(credit_limit),
            "balance": _num(balance),
            "available_credit": _num(credit_limit - balance),
            "tax_rate_default": _num(customer["tax_rate_default"]),
            "notes": customer["notes"],
            "is_active": customer["is_active"],
            "is_archived": customer["deleted_at"] is not None,
            "created_at": _dt(customer["created_at"]),
            "updated_at": _dt(customer["updated_at"]),
            "contacts": contacts,
            "addresses": addresses,
            "stats": {
                "sales_count": stat_row["sales_count"],
                "total_spent": _num(stat_row["total_spent"]),
                "returns_count": stat_row["returns_count"],
                "returns_total": _num(stat_row["returns_total"]),
            },
            "recent_sales": recent_sales,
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
    if code:
        if not CODE_RE.match(code):
            return fail("code must be 2-32 letters, digits, dashes or underscores")

    try:
        with conn.cursor() as cur:
            if code:
                cur.execute(
                    "SELECT id FROM customers WHERE code = %s AND deleted_at IS NULL",
                    (code,),
                )
                if cur.fetchone():
                    raise _ValidationError("customer code already exists: {}".format(code))
            else:
                code = _next_code(cur, "CUS")

            cur.execute(
                "INSERT INTO customers (code, customer_type, name, vat_number, "
                "email, phone, credit_limit, balance, tax_rate_default, notes, "
                "is_active) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
                "RETURNING id",
                (
                    code,
                    fields.get("customer_type", "retail"),
                    fields["name"],
                    fields.get("vat_number"),
                    fields.get("email"),
                    fields.get("phone"),
                    fields.get("credit_limit", Decimal("0")),
                    fields.get("balance", Decimal("0")),
                    fields.get("tax_rate_default", Decimal("22.00")),
                    fields.get("notes"),
                    fields.get("is_active", True),
                ),
            )
            customer_id = cur.fetchone()[0]

            _insert_contacts(cur, customer_id, contacts)
            _insert_addresses(cur, customer_id, addresses)

            conn.commit()
        _log("created customer {} ({})".format(customer_id, code))
        return ok({"id": customer_id, "code": code})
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
    customer_id = _resolve_customer_id(args, data)
    if not customer_id:
        return fail("customer id is required")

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
                "SELECT id, deleted_at FROM customers WHERE id = %s",
                (customer_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("customer not found")
            if row[1] is not None and not restore:
                raise _ValidationError(
                    "customer is archived; send restore=true to unarchive"
                )

            if restore:
                cur.execute(
                    "UPDATE customers SET deleted_at = NULL WHERE id = %s",
                    (customer_id,),
                )

            if code:
                cur.execute(
                    "SELECT id FROM customers WHERE code = %s AND deleted_at IS NULL "
                    "AND id <> %s",
                    (code, customer_id),
                )
                if cur.fetchone():
                    raise _ValidationError("customer code already exists: {}".format(code))
                fields["code"] = code

            if fields:
                assignments = ", ".join(
                    "{} = %s".format(col) for col in fields
                )
                cur.execute(
                    "UPDATE customers SET {} WHERE id = %s".format(assignments),
                    list(fields.values()) + [customer_id],
                )

            if has_contacts:
                cur.execute("DELETE FROM contacts WHERE customer_id = %s",
                            (customer_id,))
                _insert_contacts(cur, customer_id, contacts)

            if has_addresses:
                cur.execute("DELETE FROM addresses WHERE customer_id = %s",
                            (customer_id,))
                _insert_addresses(cur, customer_id, addresses)

            conn.commit()
        _log("updated customer {}".format(customer_id))
        return ok({"id": customer_id, "updated": True,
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
    customer_id = _resolve_customer_id(args, data)
    if not customer_id:
        return fail("customer id is required")
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, deleted_at FROM customers WHERE id = %s",
                (customer_id,),
            )
            row = cur.fetchone()
            if not row:
                raise _ValidationError("customer not found")
            if row[1] is not None:
                raise _ValidationError("customer is already archived")
            cur.execute(
                "UPDATE customers SET deleted_at = now() WHERE id = %s",
                (customer_id,),
            )
            conn.commit()
        _log("archived customer {}".format(customer_id))
        return ok({"archived": True, "id": customer_id})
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
        customer_id = _resolve_customer_id(args, data)
        if customer_id:
            return _get_detail(conn, customer_id)
        return _list(conn, data)
    if method == "POST":
        return _create(conn, data)
    if method == "PUT":
        return _update(conn, args, data)
    if method == "DELETE":
        return _archive(conn, args, data)
    return fail("Method not allowed: {}".format(method))