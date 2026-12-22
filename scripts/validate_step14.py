#!/usr/bin/env python3
"""
Step 14 validation — Inventory and Stock Movements backend (Task #14).

Proves the two new public actions against the live deployed backend:

  v1/inventory       GET  current stock levels (filters, availability, low stock)
                     POST stock operations: entry | exit | adjustment | transfer
  v1/stock-movements GET  append-only movement ledger (filters, pagination)

Coverage:
  * current stock levels per warehouse, product availability across warehouses,
    low-stock filtering against reorder points, search, pagination, sorting
  * stock ENTRY increases on-hand and appends a ledger movement
  * stock EXIT decreases on-hand, appends a movement, and refuses to go negative
  * stock ADJUSTMENT records a correction document (ADJ-<year>-NNNNN) with a
    constrained reason + responsible user, appends a movement, and refuses to
    drive stock negative
  * stock TRANSFER moves quantity between warehouses atomically (two movements,
    locked in deterministic order) and refuses same-warehouse / over-stock moves
  * the movement ledger exposes every required field (product, quantity, type,
    date, reference, user, notes) and is READ-ONLY over HTTP (no create/update/
    delete path), so historical movements can never be silently modified
  * the stock invariant holds: inventory.qty_on_hand == sum of ledger movements
  * a completed sale automatically registers a 'sale' movement and cancellation
    registers a compensating 'sale_return' movement (stock restored)

All mutations are net-zero (compensating operations + sale cancellation) so the
database is left with stock levels at their baseline. Ledger movements are
append-only by design and therefore remain, which is the correct audit behaviour.

Run:  python3 scripts/validate_step14.py
Exit code 0 = all checks passed.
"""

import json
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from decimal import Decimal, ROUND_HALF_EVEN

BASE = "http://localhost:5173/api/my/v1"
CENTS = Decimal("0.01")

STORE_WH = 3   # "STORE"  — Main store (is_default)
YARD_WH = 4    # "YARD"   — external storage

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


def main():
    print("== Step 14: Inventory & Stock Movements backend validation ==")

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
    yard_level = inv_level(test_variant, YARD_WH)
    baseline_yard = Decimal(str(yard_level["qty_on_hand"])) if yard_level else Decimal("0")
    print("  test variant={} product={} STORE baseline={} YARD baseline={}".format(
        test_variant, product_id, baseline_store, baseline_yard))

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
    # Phase 1 — GET /inventory : current stock levels
    # ------------------------------------------------------------------
    print("\n[1] GET /inventory — stock levels, availability, low stock")

    status, env = http("GET", "/inventory", params={"per_page": 5})
    ok, data, error = unwrap(env)
    check("default list ok", ok, error or "")
    check("list envelope fields",
          all(k in data for k in ("items", "total", "page", "per_page", "total_pages", "summary")))
    check("summary has low-stock counters",
          "low_stock_count" in data.get("summary", {})
          and "out_of_stock_count" in data.get("summary", {}))
    first = data["items"][0]
    check("item carries warehouse/variant/product/qty fields",
          all(k in first for k in ("warehouse", "variant_id", "product_id",
                                   "product_name", "sku", "qty_on_hand",
                                   "qty_reserved", "available", "reorder_point",
                                   "is_low_stock", "unit", "updated_at")))
    check("available = on_hand - reserved",
          Decimal(str(first["available"])) ==
          Decimal(str(first["qty_on_hand"])) - Decimal(str(first["qty_reserved"])))

    # warehouse filter
    status, env = http("GET", "/inventory",
                       params={"warehouse_id": STORE_WH, "per_page": 100})
    ok, wh_data, _ = unwrap(env)
    check("warehouse filter returns only that warehouse",
          ok and all(it["warehouse_id"] == STORE_WH for it in wh_data["items"]))

    # product filter
    status, env = http("GET", "/inventory",
                       params={"product_id": product_id, "per_page": 100})
    ok, prod_data, _ = unwrap(env)
    check("product filter returns only that product",
          ok and all(it["product_id"] == product_id for it in prod_data["items"]))

    # variant filter -> cross-warehouse totals (product availability)
    status, env = http("GET", "/inventory",
                       params={"variant_id": test_variant, "per_page": 100})
    ok, var_data, _ = unwrap(env)
    check("variant filter returns totals block",
          ok and "totals" in var_data)
    if ok and "totals" in var_data:
        t = var_data["totals"]
        check("totals.available = on_hand - reserved",
              Decimal(str(t["available"])) ==
              Decimal(str(t["on_hand"])) - Decimal(str(t["reserved"])))

    # low-stock filter
    status, env = http("GET", "/inventory",
                       params={"low_stock": "true", "per_page": 100})
    ok, low_data, _ = unwrap(env)
    check("low_stock filter ok", ok)
    check("low_stock rows are all at/below reorder point",
          ok and all(Decimal(str(it["qty_on_hand"])) <= Decimal(str(it["reorder_point"]))
                     for it in low_data["items"]))

    # include_zero=false hides zero rows
    status, env = http("GET", "/inventory",
                       params={"include_zero": "false", "per_page": 100})
    ok, nz_data, _ = unwrap(env)
    check("include_zero=false hides zero-stock rows",
          ok and all(Decimal(str(it["qty_on_hand"])) > 0 for it in nz_data["items"]))

    # search
    status, env = http("GET", "/inventory", params={"q": "wrench", "per_page": 100})
    ok, q_data, _ = unwrap(env)
    check("search 'wrench' matches name or sku",
          ok and len(q_data["items"]) >= 1)

    # pagination slice
    status, env = http("GET", "/inventory", params={"page": 2, "per_page": 5})
    ok, p2, _ = unwrap(env)
    status, env = http("GET", "/inventory", params={"page": 1, "per_page": 5})
    ok, p1, _ = unwrap(env)
    check("pagination page 2 differs from page 1",
          ok and p2["items"] and p1["items"]
          and p2["items"][0]["variant_id"] != p1["items"][0]["variant_id"])

    # sort by qty desc
    status, env = http("GET", "/inventory",
                       params={"sort": "qty", "order": "desc", "per_page": 100})
    ok, sort_data, _ = unwrap(env)
    qtys = [Decimal(str(it["qty_on_hand"])) for it in sort_data["items"]] if ok else []
    check("sort qty desc is non-increasing",
          ok and all(qtys[i] >= qtys[i + 1] for i in range(len(qtys) - 1)))

    # ------------------------------------------------------------------
    # Phase 2 — POST /inventory : stock operations
    # ------------------------------------------------------------------
    print("\n[2] POST /inventory — entry / exit / adjustment / transfer")

    def op(body):
        return http("POST", "/inventory", body=body)

    # --- ENTRY (+7) ---
    before = movement_id_set(test_variant, STORE_WH)
    status, env = op({"operation": "entry", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": 7})
    ok, res, error = unwrap(env)
    check("entry ok", ok, error or "")
    check("entry qty_after = baseline + 7",
          ok and Decimal(str(res["qty_after"])) == baseline_store + 7,
          str(res.get("qty_after")) if ok else "")
    new = new_movements(before, test_variant, STORE_WH)
    check("entry appended one movement", ok and len(new) == 1, str(len(new)))
    check("entry movement type=count qty=+7",
          new and new[0]["movement_type"] == "count" and Decimal(str(new[0]["qty"])) == 7)
    lvl = inv_level(test_variant, STORE_WH)
    check("entry updated inventory row",
          lvl and Decimal(str(lvl["qty_on_hand"])) == baseline_store + 7)

    # --- EXIT (-4) ---
    before = movement_id_set(test_variant, STORE_WH)
    status, env = op({"operation": "exit", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": 4})
    ok, res, error = unwrap(env)
    check("exit ok", ok, error or "")
    check("exit qty_after = prev - 4",
          ok and Decimal(str(res["qty_after"])) == baseline_store + 7 - 4)
    new = new_movements(before, test_variant, STORE_WH)
    check("exit appended one movement", ok and len(new) == 1)
    check("exit movement type=damage qty=-4",
          new and new[0]["movement_type"] == "damage" and Decimal(str(new[0]["qty"])) == -4)

    # --- EXIT over stock -> rejected ---
    status, env = op({"operation": "exit", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": 999999})
    ok, _, error = unwrap(env)
    check("exit over stock rejected", not ok)
    check("exit over stock message",
          bool(error) and "insufficient stock" in error, str(error))

    # --- ADJUSTMENT (-3, reason=damage) -> correction document ---
    before = movement_id_set(test_variant, STORE_WH)
    status, env = op({"operation": "adjustment", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": -3, "reason": "damage",
                      "note": "step14 validation correction"})
    ok, res, error = unwrap(env)
    check("adjustment ok", ok, error or "")
    check("adjustment qty_after = prev - 3 (back to baseline)",
          ok and Decimal(str(res["qty_after"])) == baseline_store,
          str(res.get("qty_after")) if ok else "")
    adj = res.get("adjustment", {}) if ok else {}
    check("adjustment document number ADJ-<year>-NNNNN",
          str(adj.get("number", "")).startswith("ADJ-"))
    check("adjustment records reason", adj.get("reason") == "damage")
    new = new_movements(before, test_variant, STORE_WH)
    check("adjustment appended one movement", ok and len(new) == 1)
    check("adjustment movement type=adjustment qty=-3",
          new and new[0]["movement_type"] == "adjustment"
          and Decimal(str(new[0]["qty"])) == -3)
    check("adjustment movement references correction doc",
          new and new[0]["doc_type"] == "adjustment"
          and new[0]["document_number"] == adj.get("number"))

    # --- ADJUSTMENT without reason -> rejected ---
    status, env = op({"operation": "adjustment", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": -1})
    ok, _, error = unwrap(env)
    check("adjustment without reason rejected", not ok)
    check("adjustment reason message",
          bool(error) and "reason is required" in error, str(error))

    # --- ADJUSTMENT invalid reason -> rejected ---
    status, env = op({"operation": "adjustment", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": -1, "reason": "oops"})
    ok, _, error = unwrap(env)
    check("adjustment invalid reason rejected", not ok)

    # --- ADJUSTMENT that would go negative -> rejected ---
    status, env = op({"operation": "adjustment", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": -999999, "reason": "count_correction"})
    ok, _, error = unwrap(env)
    check("negative-stock adjustment rejected", not ok)
    check("negative-stock message",
          bool(error) and "negative" in error, str(error))

    # --- ADJUSTMENT with unknown responsible user -> rejected ---
    status, env = op({"operation": "adjustment", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": -1, "reason": "damage",
                      "user_id": 99999999})
    ok, _, error = unwrap(env)
    check("adjustment with unknown user rejected", not ok)
    check("unknown user message",
          bool(error) and "user not found" in error, str(error))

    # --- TRANSFER STORE -> YARD (+5) ---
    before_store = movement_id_set(test_variant, STORE_WH)
    before_yard = movement_id_set(test_variant, YARD_WH)
    status, env = op({"operation": "transfer", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "to_warehouse_id": YARD_WH, "qty": 5})
    ok, res, error = unwrap(env)
    check("transfer ok", ok, error or "")
    check("transfer source decreased by 5",
          ok and Decimal(str(res["from"]["qty_after"])) == baseline_store - 5)
    check("transfer destination increased by 5",
          ok and Decimal(str(res["to"]["qty_after"])) == baseline_yard + 5)
    new_store = new_movements(before_store, test_variant, STORE_WH)
    new_yard = new_movements(before_yard, test_variant, YARD_WH)
    check("transfer appended one movement per warehouse",
          ok and len(new_store) == 1 and len(new_yard) == 1)
    check("transfer source movement qty=-5",
          new_store and new_store[0]["movement_type"] == "transfer"
          and Decimal(str(new_store[0]["qty"])) == -5)
    check("transfer destination movement qty=+5",
          new_yard and new_yard[0]["movement_type"] == "transfer"
          and Decimal(str(new_yard[0]["qty"])) == 5)
    lvl_s = inv_level(test_variant, STORE_WH)
    lvl_y = inv_level(test_variant, YARD_WH)
    check("transfer updated both inventory rows",
          lvl_s and lvl_y
          and Decimal(str(lvl_s["qty_on_hand"])) == baseline_store - 5
          and Decimal(str(lvl_y["qty_on_hand"])) == baseline_yard + 5)

    # --- TRANSFER same warehouse -> rejected ---
    status, env = op({"operation": "transfer", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "to_warehouse_id": STORE_WH, "qty": 1})
    ok, _, error = unwrap(env)
    check("same-warehouse transfer rejected", not ok)
    check("same-warehouse message",
          bool(error) and "must differ" in error, str(error))

    # --- TRANSFER over source stock -> rejected ---
    status, env = op({"operation": "transfer", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "to_warehouse_id": YARD_WH, "qty": 999999})
    ok, _, error = unwrap(env)
    check("over-stock transfer rejected", not ok)
    check("over-stock transfer message",
          bool(error) and "insufficient stock" in error, str(error))

    # --- invalid operation / variant / qty -> rejected ---
    status, env = op({"operation": "teleport", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": 1})
    ok, _, error = unwrap(env)
    check("invalid operation rejected", not ok)
    check("invalid operation message",
          bool(error) and "operation must be one of" in error, str(error))

    status, env = op({"operation": "entry", "variant_id": 99999999,
                      "warehouse_id": STORE_WH, "qty": 1})
    ok, _, error = unwrap(env)
    check("unknown variant rejected", not ok)
    check("unknown variant message",
          bool(error) and "variant not found" in error, str(error))

    status, env = op({"operation": "entry", "variant_id": test_variant,
                      "warehouse_id": STORE_WH, "qty": 0})
    ok, _, error = unwrap(env)
    check("zero-qty entry rejected", not ok)

    # --- compensate the transfer: YARD -> STORE (+5) restores baseline ---
    status, env = op({"operation": "transfer", "variant_id": test_variant,
                      "warehouse_id": YARD_WH, "to_warehouse_id": STORE_WH, "qty": 5})
    ok, res, error = unwrap(env)
    check("compensating transfer ok", ok, error or "")
    lvl_s = inv_level(test_variant, STORE_WH)
    lvl_y = inv_level(test_variant, YARD_WH)
    check("stock restored to baseline after compensation",
          lvl_s and lvl_y
          and Decimal(str(lvl_s["qty_on_hand"])) == baseline_store
          and Decimal(str(lvl_y["qty_on_hand"])) == baseline_yard,
          "STORE={} YARD={}".format(
              lvl_s["qty_on_hand"] if lvl_s else None,
              lvl_y["qty_on_hand"] if lvl_y else None))

    # ------------------------------------------------------------------
    # Phase 3 — GET /stock-movements : the ledger
    # ------------------------------------------------------------------
    print("\n[3] GET /stock-movements — ledger fields, filters, read-only")

    status, env = http("GET", "/stock-movements", params={"per_page": 5})
    ok, data, error = unwrap(env)
    check("ledger list ok", ok, error or "")
    check("ledger envelope fields",
          all(k in data for k in ("items", "total", "page", "per_page", "total_pages")))
    m = data["items"][0]
    check("movement carries every required field",
          all(k in m for k in ("id", "created_at", "movement_type", "qty",
                               "warehouse", "variant_id", "sku", "product_id",
                               "product_name", "unit", "doc_type", "doc_id",
                               "document_number", "unit_cost", "user", "note")))

    # filter by variant
    status, env = http("GET", "/stock-movements",
                       params={"variant_id": test_variant, "per_page": 100})
    ok, vm, _ = unwrap(env)
    check("ledger variant filter",
          ok and all(it["variant_id"] == test_variant for it in vm["items"]))

    # filter by movement_type
    status, env = http("GET", "/stock-movements",
                       params={"movement_type": "transfer", "per_page": 100})
    ok, tm, _ = unwrap(env)
    check("ledger movement_type filter",
          ok and all(it["movement_type"] == "transfer" for it in tm["items"]))

    # filter by warehouse
    status, env = http("GET", "/stock-movements",
                       params={"warehouse_id": YARD_WH, "per_page": 100})
    ok, wm, _ = unwrap(env)
    check("ledger warehouse filter",
          ok and all(it["warehouse"]["id"] == YARD_WH for it in wm["items"]))

    # date range filter (today)
    import datetime
    today = datetime.date.today().isoformat()
    status, env = http("GET", "/stock-movements",
                       params={"date_from": today, "date_to": today, "per_page": 100})
    ok, dm, _ = unwrap(env)
    check("ledger date filter ok", ok)

    # invalid movement_type / date -> rejected
    status, env = http("GET", "/stock-movements", params={"movement_type": "bogus"})
    ok, _, error = unwrap(env)
    check("invalid movement_type rejected", not ok)
    status, env = http("GET", "/stock-movements", params={"date_from": "not-a-date"})
    ok, _, error = unwrap(env)
    check("invalid date_from rejected", not ok)

    # READ-ONLY enforcement: no create/update/delete path exists
    status, env = http("POST", "/stock-movements", body={"qty": 1})
    ok, _, error = unwrap(env)
    check("ledger rejects POST (append-only over HTTP)", not ok)
    check("ledger POST message",
          bool(error) and "Method not allowed" in error, str(error))
    status, env = http("PUT", "/stock-movements", body={"id": 1})
    ok, _, error = unwrap(env)
    check("ledger rejects PUT (immutable over HTTP)", not ok)
    status, env = http("DELETE", "/stock-movements", body={"id": 1})
    ok, _, error = unwrap(env)
    check("ledger rejects DELETE (immutable over HTTP)", not ok)

    # ------------------------------------------------------------------
    # Phase 4 — consistency: the stock invariant
    # ------------------------------------------------------------------
    print("\n[4] Stock invariant — qty_on_hand == sum of ledger movements")

    for wh, label in ((STORE_WH, "STORE"), (YARD_WH, "YARD")):
        movs = all_movements(variant_id=test_variant, warehouse_id=wh)
        lvl = inv_level(test_variant, wh)
        if movs is None or lvl is None:
            check("invariant readable for {}".format(label), False)
            continue
        ledger_sum = sum(Decimal(str(m["qty"])) for m in movs)
        check("{}: qty_on_hand == sum(movements)".format(label),
              Decimal(str(lvl["qty_on_hand"])) == ledger_sum,
              "on_hand={} ledger_sum={}".format(lvl["qty_on_hand"], ledger_sum))

    # ------------------------------------------------------------------
    # Phase 5 — sale integration: automatic movement + cancellation
    # ------------------------------------------------------------------
    print("\n[5] Sale integration — automatic movement, cancellation restores stock")

    stock_before_sale = Decimal(str(inv_level(test_variant, STORE_WH)["qty_on_hand"]))
    qty = 2
    _sub, _disc, _tax, exp_total = line_math(qty, retail_price, 0, tax_rate)

    before = movement_id_set(test_variant, STORE_WH)
    sale_body = {
        "items": [{"variant_id": test_variant, "qty": qty,
                   "unit_price": float(retail_price), "tax_rate": float(tax_rate)}],
        "payments": [{"method": "card", "amount": float(exp_total)}],
        "warehouse_id": STORE_WH,
        "idempotency_key": "step14-{}".format(uuid.uuid4()),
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
        check("sale decremented stock by qty",
              lvl and Decimal(str(lvl["qty_on_hand"])) == stock_before_sale - qty)

        # cancel -> compensating 'sale_return' movement, stock restored
        before2 = movement_id_set(test_variant, STORE_WH)
        status, env = http("PUT", "/sales", body={
            "id": sale.get("id"), "action": "cancel",
            "reason": "step14 validation cleanup"})
        ok, cancelled, error = unwrap(env)
        check("sale cancelled", ok, error or "")
        new2 = new_movements(before2, test_variant, STORE_WH)
        check("cancellation registered a 'sale_return' movement",
              any(m["movement_type"] == "sale_return"
                  and Decimal(str(m["qty"])) == qty for m in new2),
              str([m["movement_type"] for m in new2]))
        lvl = inv_level(test_variant, STORE_WH)
        check("cancellation restored stock",
              lvl and Decimal(str(lvl["qty_on_hand"])) == stock_before_sale)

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