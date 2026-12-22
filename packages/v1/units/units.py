"""
v1/units — list units of measure.

Public, read-only. Returns the active units of measure used by product
variants. Reference data lives in the database (never hardcoded) so the
frontend can render unit selectors from the live catalog.

Response envelope (docs/backend-conventions.md §8):
    {"success": true, "data": {"items": [...], "total": N}, "error": null}
"""


def _log(message):
    print("[v1/units] {}".format(message), flush=True)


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
                "SELECT id, code, name, kind, decimals "
                "FROM units_of_measure WHERE is_active ORDER BY code"
            )
            rows = cur.fetchall()
        items = [
            {"id": r[0], "code": r[1], "name": r[2], "kind": r[3], "decimals": r[4]}
            for r in rows
        ]
        return ok({"items": items, "total": len(items)})
    except Exception as e:
        _log("FAILED {}".format(e))
        return fail(e)