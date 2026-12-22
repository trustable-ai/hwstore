"""
v1/categories — list product categories.

Public, read-only. Returns the active product categories with a live count of
the non-archived products in each. Categories are configurable data stored in
the database (never hardcoded), so the frontend renders the category tree and
product filters from this endpoint.

Response envelope (docs/backend-conventions.md §8):
    {"success": true, "data": {"items": [...], "total": N}, "error": null}
"""


def _log(message):
    print("[v1/categories] {}".format(message), flush=True)


def ok(data):
    return {"success": True, "data": data, "error": None}


def fail(error):
    return {"success": False, "data": {}, "error": str(error)}


def request_method(args):
    return (args.get("__ow_method") or args.get("method") or "GET").upper()


def main(args, ctx=None):
    if not isinstance(args, dict):
        return fail("args must be a JSON object")
    if not ctx or not hasattr(ctx, "POSTGRESQL"):
        return fail("Database not configured")

    method = request_method(args)
    if method != "GET":
        return fail("Method not allowed: {}".format(method))

    conn = ctx.POSTGRESQL
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT c.id, c.name, c.slug, c.description, c.sort_order, "
                "       COUNT(p.id) AS product_count "
                "FROM product_categories c "
                "LEFT JOIN products p ON p.category_id = c.id AND p.deleted_at IS NULL "
                "WHERE c.deleted_at IS NULL AND c.is_active "
                "GROUP BY c.id, c.name, c.slug, c.description, c.sort_order "
                "ORDER BY c.sort_order, c.name"
            )
            rows = cur.fetchall()
        items = [
            {
                "id": r[0],
                "name": r[1],
                "slug": r[2],
                "description": r[3],
                "sort_order": r[4],
                "product_count": r[5],
            }
            for r in rows
        ]
        return ok({"items": items, "total": len(items)})
    except Exception as e:
        _log("FAILED {}".format(e))
        return fail(e)