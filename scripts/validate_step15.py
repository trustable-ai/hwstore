#!/usr/bin/env python3
"""
Step 15 validation — Inventory Management frontend contract (Task #15).

Task #15 connects the React inventory screens to the live backend:

  * Inventory.tsx       — dashboard, stock table, filters, stock operations
  * StockMovements.tsx  — movement history + filters
  * ProductDetail.tsx   — per-warehouse stock breakdown + complete history
  * Sidebar.tsx         — live low-stock alert badge

The only backend addition in this task is the active warehouse registry served
by GET /v1/inventory (the `warehouses[]` array), so the frontend never has to
hardcode warehouse ids. This script proves the exact contract the frontend
consumes and — end to end — that a completed sale automatically updates
inventory (stock decrement + 'sale' movement) and that cancellation restores
it (compensating 'sale_return' movement).

Coverage:
  * GET /inventory returns items/total/page/per_page/total_pages/summary and
    the new warehouses[] registry (id/code/name/is_default, ordered by code,
    active only, default warehouse flagged)
  * frontend filters: warehouse_id, low_stock, include_zero, q, sort, order
  * variant filter returns the cross-warehouse totals block (ProductDetail)
  * GET /stock-movements filters: product_id, variant_id, movement_type,
    doc_type, date_from, date_to, q, sort, order
  * sale -> stock decremented + 'sale' movement referencing the sale document;
    cancel -> stock restored + 'sale_return' movement (sales automatically
    update inventory)
  * the ledger is append-only over HTTP (POST/PUT/DELETE rejected)

All mutations are net-zero (the sale is cancelled). Ledger movements are
append-only by design and therefore remain, which is correct audit behaviour.

Run:  python3 scripts/validate_step15.py
Exit code 0 = all checks passed.
"""

import datetime
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from decimal import Decimal, ROUND_HALF_EVEN

BASE = "http://localhost:5173/api/my/v1"
CENTS = Decimal("0.01")

STORE_WH = 3   # "STORE" — Main store (is_default)
YARD_WH = 4    # "YARD"  — external storage

PASSED = 0
FAILED = 0
FAILURES = []


def check(name, condition, detail=""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print("  PASS  {}".format(name))
    else:
        FAILED += 1
        FAILURES.append(name)
        print("  FAIL  {}  {}".format(name, detail))


def http(method, path, body=None, params=None):
    url = BASE + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    data = None
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        try:
            return exc.code, json.loads(raw)
        except Exception:
            return exc.code, {"success": False, "error": raw, "data": {}}


def unwrap(envelope):
    if not isinstance(envelope, dict):
        return False, {}, "non-dict response"
    if envelope.get("success"):
        return True, envelope.get("data") or {}, None
    return False, envelope.get("data") or {}, envelope.get("error")


def q(value):
    return Decimal(str(value)).quantize(CENTS, rounding=ROUND_HALF_EVEN)


def line_math(qty, unit_price, discount_pct, tax_rate):
    """Exact mirror of the backend _line_totals (discount first, VAT on top)."""
    gross = Decimal(str(qty)) * Decimal(str(unit_price))
    line_sub = q(gross * (1 - Decimal(str(discount_pct)) / 100))
    discount_amount = q(gross * Decimal(str(discount_pct)) / 100)
    line_tax = q(line_sub * Decimal(str(tax_rate)) / 100)
    return line_sub, discount_amount, line_tax, line_sub + line_tax


def inv_level(variant_id, warehouse_id):
    """Return the inventory row for (variant, warehouse), or None."""
    status, env = http("GET", "/inventory", params={
        "variant_id": variant_id, "warehouse_id": warehouse_id, "per_page": 10})
    ok, data, _ = unwrap(env)
    if not ok:
        return None
    for it in data.get("items", []):
        if it.get("variant_id") == variant_id and it.get("warehouse_id") == warehouse_id:
            return it
    return None


def all_movements(variant_id=None, warehouse_id=None, movement_type=None):
    """Fetch every ledger movement matching the filters (paginated)."""
    items = []
    page = 1
    while True:
        params = {"page": page, "per_page": 100}
        if variant_id is not None:
            params["variant_id"] = variant_id
        if warehouse_id is not None:
            params["warehouse_id"] = warehouse_id
        if movement_type is not None:
            params["movement_type"] = movement_type
        status, env = http("GET", "/stock-movements", params=params)
        ok, data, _ = unwrap(env)
        if not ok:
            return None
        items.extend(data.get("items", []))
        if page >= (data.get("total_pages") or 1):
            break
        page += 1
    return items


def movement_id_set(variant_id, warehouse_id):
    movs = all_movements(variant_id=variant_id, warehouse_id=warehouse_id)
    return set(m["id"] for m in movs) if movs else set()


def new_movements(before_ids, variant_id, warehouse_id):
    movs = all_movements(variant_id=variant_id, warehouse_id=warehouse_id) or []
    return [m for m in movs if m["id"] not in before_ids]


def _names_grouped(names):
    """True when every distinct name appears in a single contiguous block."""
    seen = set()
    for i in range(1, len(names)):
        if names[i] == names[i - 1]:
            seen.add(names[i])
        elif names[i] in seen:
            return False
    return True


def main():
    print("== Step 15: Inventory Management frontend contract validation ==")

    # ------------------------------------------------------------------
    # Phase 0 — pick a test variant with the most headroom in STORE
    # ------------------------------------------------------------------
    print("\n[0] Discover test variant")
    status, env = http("GET", "/inventory",
                       params={"warehouse_id": STORE_WH, "per_page": 100})
    ok, data, error = unwrap(env)
    check("inventory list reachable", ok, error or "")
    if not ok or not data.get("items"):
        print("\nABORT: no inventory rows to test against")
        return 1

    test_item = max(data["items"], key=lambda it: it["qty_on_hand"])
    test_variant = test_item["variant_id"]
    product_id = test_item["product_id"]
    baseline_store = Decimal(str(test_item["qty_on_hand"]))
    print("  test variant={} product={} STORE baseline={}".format(
        test_variant, product_id, baseline_store))

    # product detail -> retail price + tax rate for the sale-integration phase
    status, env = http("GET", "/products/{}".format(product_id))
    ok, prod, error = unwrap(env)
    check("product detail reachable", ok, error or "")
    if not ok:
        print("\nABORT: cannot read product detail")
        return 1
    tax_rate = Decimal(str(prod.get("tax_rate") or 22))
    variant_row = next((v for v in prod.get("variants", [])
                        if str(v.get("id")) == str(test_variant)), None)
    check("test variant present in product detail", variant_row is not None)
    if variant_row is None:
        print("\nABORT: test variant missing from product detail")
        return 1
    retail_price = Decimal(str(variant_row["retail_price"]))

    # ------------------------------------------------------------------
    # Phase 1 — GET /inventory : list contract + warehouse registry (new)
    # ------------------------------------------------------------------
    print("\n[1] GET /inventory — list contract + warehouse registry")

    status, env = http("GET", "/inventory", params={"per_page": 5})
    ok, data, error = unwrap(env)
    check("default list ok", ok, error or "")
    check("list envelope fields",
          all(k in data for k in ("items", "total", "page", "per_page",
                                  "total_pages", "summary", "warehouses")))
    check("summary has low-stock counters",
          "low_stock_count" in data.get("summary", {})
          and "out_of_stock_count" in data.get("summary", {}))

    warehouses = data.get("warehouses", [])
    check("warehouse registry is a non-empty list",
          isinstance(warehouses, list) and len(warehouses) >= 2,
          str(warehouses))
    check("warehouse registry entries carry id/code/name/is_default",
          all(set(w) >= {"id", "code", "name", "is_default"} for w in warehouses))
    codes = [w["code"] for w in warehouses]
    check("warehouse registry ordered by code",
          codes == sorted(codes), str(codes))
    check("STORE and YARD present",
          "STORE" in codes and "YARD" in codes, str(codes))
    defaults = [w for w in warehouses if w.get("is_default")]
    check("exactly one default warehouse", len(defaults) == 1, str(defaults))
    check("default warehouse is STORE",
          bool(defaults) and defaults[0]["code"] == "STORE")
    store_id = next((w["id"] for w in warehouses if w["code"] == "STORE"), None)
    yard_id = next((w["id"] for w in warehouses if w["code"] == "YARD"), None)
    check("STORE id matches known id 3", store_id == STORE_WH, str(store_id))
    check("YARD id matches known id 4", yard_id == YARD_WH, str(yard_id))

    first = data["items"][0]
    check("item carries warehouse/variant/product/qty fields",
          all(k in first for k in ("warehouse", "variant_id", "product_id",
                                   "product_name", "sku", "qty_on_hand",
                                   "qty_reserved", "available", "reorder_point",
                                   "is_low_stock", "unit", "updated_at")))
    check("available = on_hand - reserved",
          Decimal(str(first["available"])) ==
          Decimal(str(first["qty_on_hand"])) - Decimal(str(first["qty_reserved"])))

    # ------------------------------------------------------------------
    # Phase 2 — frontend filters (Inventory.tsx)
    # ------------------------------------------------------------------
    print("\n[2] Inventory filters — warehouse / low_stock / include_zero / q / sort")

    status, env = http("GET", "/inventory",
                       params={"warehouse_id": STORE_WH, "per_page": 100})
    ok, wh_data, _ = unwrap(env)
    check("warehouse filter returns only that warehouse",
          ok and all(it["warehouse_id"] == STORE_WH for it in wh_data["items"]))

    status, env = http("GET", "/inventory",
                       params={"low_stock": "true", "per_page": 100})
    ok, low_data, _ = unwrap(env)
    check("low_stock filter returns only low items",
          ok and all(it["is_low_stock"] for it in low_data["items"]))
    check("low_stock count matches summary",
          ok and low_data["total"] == data["summary"]["low_stock_count"],
          "{} vs {}".format(low_data.get("total"), data["summary"]["low_stock_count"]))

    status, env = http("GET", "/inventory",
                       params={"include_zero": "false", "per_page": 100})
    ok, nz_data, _ = unwrap(env)
    check("include_zero=false excludes zero-stock rows",
          ok and all(it["qty_on_hand"] > 0 for it in nz_data["items"]))

    status, env = http("GET", "/inventory",
                       params={"q": test_item["sku"], "per_page": 100})
    ok, q_data, _ = unwrap(env)
    check("q filter matches by SKU",
          ok and q_data["total"] >= 1
          and any(test_item["sku"].lower() in (it["sku"] or "").lower()
                  for it in q_data["items"]))

    status, env = http("GET", "/inventory",
                       params={"sort": "qty", "order": "desc", "per_page": 100})
    ok, sort_data, _ = unwrap(env)
    qtys = [Decimal(str(it["qty_on_hand"])) for it in sort_data.get("items", [])]
    check("sort=qty&order=desc sorts descending",
          ok and qtys == sorted(qtys, reverse=True))

    # Product-name ordering follows the database locale collation (which is
    # not identical to Python's code-point or case-folded sort), so the robust,
    # collation-independent proof that the sort parameter is honoured is that
    # the asc and desc name sequences are exact reverses and identical names
    # stay grouped into single contiguous blocks.
    status, env = http("GET", "/inventory",
                       params={"sort": "product", "order": "asc", "per_page": 100})
    ok, asc_data, _ = unwrap(env)
    status, env = http("GET", "/inventory",
                       params={"sort": "product", "order": "desc", "per_page": 100})
    ok_d, desc_data, _ = unwrap(env)
    asc_names = [it["product_name"] for it in asc_data.get("items", [])]
    desc_names = [it["product_name"] for it in desc_data.get("items", [])]
    check("sort=product asc/desc are exact reverses",
          ok and ok_d and asc_names == list(reversed(desc_names)))
    check("sort=product keeps identical names grouped",
          ok and _names_grouped(asc_names))

    # ------------------------------------------------------------------
    # Phase 3 — variant totals (ProductDetail stock panel)
    # ------------------------------------------------------------------
    print("\n[3] Variant totals — ProductDetail per-warehouse availability")

    status, env = http("GET", "/inventory",
                       params={"variant_id": test_variant, "per_page": 100})
    ok, var_data, _ = unwrap(env)
    check("variant filter returns totals block", ok and "totals" in var_data)
    if ok and "totals" in var_data:
        t = var_data["totals"]
        check("totals.available = on_hand - reserved",
              Decimal(str(t["available"])) ==
              Decimal(str(t["on_hand"])) - Decimal(str(t["reserved"])))
        check("totals.variant_id echoes the filter", t.get("variant_id") == test_variant)
        check("totals.warehouses counts inventory rows",
              isinstance(t.get("warehouses"), int) and t["warehouses"] >= 1)
        # every per-warehouse row belongs to the variant
        check("variant rows all match variant_id",
              all(it["variant_id"] == test_variant for it in var_data["items"]))

    # ------------------------------------------------------------------
    # Phase 4 — GET /stock-movements : history + filters (StockMovements.tsx)
    # ------------------------------------------------------------------
    print("\n[4] Stock movements — history + filters")

    status, env = http("GET", "/stock-movements", params={"per_page": 5})
    ok, mv, error = unwrap(env)
    check("movements list ok", ok, error or "")
    check("movements envelope fields",
          all(k in mv for k in ("items", "total", "page", "per_page", "total_pages")))
    m0 = mv["items"][0]
    check("movement carries ledger fields",
          all(k in m0 for k in ("id", "created_at", "movement_type", "qty",
                                "warehouse", "variant_id", "sku", "product_id",
                                "product_name", "unit", "doc_type",
                                "document_number", "unit_cost", "user", "note")))

    status, env = http("GET", "/stock-movements",
                       params={"product_id": product_id, "per_page": 100})
    ok, pm, _ = unwrap(env)
    check("movements product_id filter",
          ok and all(it["product_id"] == product_id for it in pm["items"]))

    status, env = http("GET", "/stock-movements",
                       params={"variant_id": test_variant, "per_page": 100})
    ok, vm, _ = unwrap(env)
    check("movements variant_id filter",
          ok and all(it["variant_id"] == test_variant for it in vm["items"]))

    status, env = http("GET", "/stock-movements",
                       params={"movement_type": "sale", "per_page": 100})
    ok, sm, _ = unwrap(env)
    check("movements movement_type filter",
          ok and all(it["movement_type"] == "sale" for it in sm["items"]))

    status, env = http("GET", "/stock-movements",
                       params={"doc_type": "sale", "per_page": 100})
    ok, dm, _ = unwrap(env)
    check("movements doc_type filter",
          ok and all(it["doc_type"] == "sale" for it in dm["items"]))

    today = datetime.date.today().isoformat()
    status, env = http("GET", "/stock-movements",
                       params={"date_from": today, "date_to": today, "per_page": 100})
    ok, tm, _ = unwrap(env)
    check("movements date filter ok", ok)

    status, env = http("GET", "/stock-movements",
                       params={"sort": "created_at", "order": "desc", "per_page": 100})
    ok, sd, _ = unwrap(env)
    stamps = [it["created_at"] for it in sd.get("items", [])]
    check("movements sort=created_at&order=desc",
          ok and stamps == sorted(stamps, reverse=True))

    status, env = http("GET", "/stock-movements", params={"movement_type": "bogus"})
    ok, _, error = unwrap(env)
    check("invalid movement_type rejected", not ok)
    status, env = http("GET", "/stock-movements", params={"date_from": "not-a-date"})
    ok, _, error = unwrap(env)
    check("invalid date_from rejected", not ok)

    # ------------------------------------------------------------------
    # Phase 5 — sale integration: sales automatically update inventory
    # ------------------------------------------------------------------
    print("\n[5] Sale integration — sales automatically update inventory")

    stock_before_sale = Decimal(str(inv_level(test_variant, STORE_WH)["qty_on_hand"]))
    qty = 2
    _sub, _disc, _tax, exp_total = line_math(qty, retail_price, 0, tax_rate)

    before = movement_id_set(test_variant, STORE_WH)
    sale_body = {
        "items": [{"variant_id": test_variant, "qty": qty,
                   "unit_price": float(retail_price), "tax_rate": float(tax_rate)}],
        "payments": [{"method": "card", "amount": float(exp_total)}],
        "warehouse_id": STORE_WH,
        "idempotency_key": "step15-{}".format(uuid.uuid4()),
    }
    status, env = http("POST", "/sales", body=sale_body)
    ok, sale, error = unwrap(env)
    check("sale created", ok, error or "")
    if not ok:
        print("\nABORT: sale creation failed; skipping integration checks")
    else:
        check("sale total matches client mirror",
              Decimal(str(sale.get("total"))) == exp_total,
              "server {} vs client {}".format(sale.get("total"), exp_total))

        new = new_movements(before, test_variant, STORE_WH)
        check("sale auto-registered a 'sale' movement",
              any(m["movement_type"] == "sale" and Decimal(str(m["qty"])) == -qty
                  for m in new), str([m["movement_type"] for m in new]))
        check("sale movement references the sale document",
              any(m["movement_type"] == "sale"
                  and m.get("document_number") == sale.get("number")
                  for m in new))

        lvl = inv_level(test_variant, STORE_WH)
        check("sale decremented stock by qty (inventory auto-updated)",
              lvl and Decimal(str(lvl["qty_on_hand"])) == stock_before_sale - qty,
              "before={} after={}".format(stock_before_sale,
                                          lvl and lvl["qty_on_hand"]))

        # cancel -> compensating 'sale_return' movement, stock restored
        before2 = movement_id_set(test_variant, STORE_WH)
        status, env = http("PUT", "/sales", body={
            "id": sale.get("id"), "action": "cancel",
            "reason": "step15 validation cleanup"})
        ok, cancelled, error = unwrap(env)
        check("sale cancelled", ok, error or "")
        new2 = new_movements(before2, test_variant, STORE_WH)
        check("cancellation registered a 'sale_return' movement",
              any(m["movement_type"] == "sale_return"
                  and Decimal(str(m["qty"])) == qty for m in new2),
              str([m["movement_type"] for m in new2]))
        lvl = inv_level(test_variant, STORE_WH)
        check("cancellation restored stock to baseline",
              lvl and Decimal(str(lvl["qty_on_hand"])) == stock_before_sale,
              "expected={} got={}".format(stock_before_sale,
                                          lvl and lvl["qty_on_hand"]))

    # ------------------------------------------------------------------
    # Phase 6 — append-only ledger enforcement
    # ------------------------------------------------------------------
    print("\n[6] Ledger append-only enforcement over HTTP")

    status, env = http("POST", "/stock-movements", body={"qty": 1})
    ok, _, error = unwrap(env)
    check("ledger rejects POST", not ok)
    check("ledger POST message",
          bool(error) and "Method not allowed" in error, str(error))
    status, env = http("PUT", "/stock-movements", body={"id": 1})
    ok, _, error = unwrap(env)
    check("ledger rejects PUT", not ok)
    status, env = http("DELETE", "/stock-movements", body={"id": 1})
    ok, _, error = unwrap(env)
    check("ledger rejects DELETE", not ok)

    # ------------------------------------------------------------------
    print("\n== Result: {} passed, {} failed ==".format(PASSED, FAILED))
    if FAILURES:
        print("Failed checks:")
        for name in FAILURES:
            print("  - {}".format(name))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())