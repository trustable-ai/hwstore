#!/usr/bin/env python3
"""
Step 12 validation — Point of Sale & Sales Management backend.

Exercises v1/sales and v1/payment-methods over real HTTP against the
Trustant-managed dev server, proving:

  * payment-methods list / update lifecycle
  * sale creation with a customer and anonymous walk-in sales
  * server-side price / discount / VAT / quantity recomputation
  * split payments and payment-total enforcement
  * receipt generation
  * idempotency-key duplicate-submission prevention
  * sale history (list, filters, search) and detail (query + URL item route)
  * sale cancellation reversing stock via the append-only movement ledger
  * inventory consistency (qty_on_hand tracks movements)
  * server-side validation errors

Run:  python3 scripts/validate_step12.py
Exit code 0 = all checks passed.
"""

import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal

BASE = "http://localhost:5173/api/my/v1"
CENTS = Decimal("0.01")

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
    """Return (ok, data, error) normalising the {success,data,error} envelope."""
    if not isinstance(envelope, dict):
        return False, {}, "non-dict response"
    if envelope.get("success"):
        return True, envelope.get("data") or {}, None
    return False, envelope.get("data") or {}, envelope.get("error")


def line_totals(qty, unit_price, discount_pct, tax_rate):
    """Mirror of the server's per-line money math (setup/database convention)."""
    gross = qty * unit_price
    line_sub = (gross * (Decimal(1) - discount_pct / Decimal(100))).quantize(CENTS)
    discount_amount = (gross * discount_pct / Decimal(100)).quantize(CENTS)
    line_tax = (line_sub * tax_rate / Decimal(100)).quantize(CENTS)
    line_total = line_sub + line_tax
    return line_sub, line_tax, line_total, discount_amount


def expected_cart_total(items):
    """items: list of (qty, unit_price, discount_pct, tax_rate). Returns totals."""
    subtotal = Decimal(0)
    tax_total = Decimal(0)
    for qty, price, disc, tax in items:
        line_sub, line_tax, _lt, _da = line_totals(qty, price, disc, tax)
        subtotal += line_sub
        tax_total += line_tax
    return subtotal, tax_total, subtotal + tax_total


def money_str(value):
    return str(Decimal(value).quantize(CENTS))


def main():
    print("=== Step 12: POS & Sales Management validation ===\n")

    # ------------------------------------------------------------------
    # Phase 1 — gather reference data
    # ------------------------------------------------------------------
    print("[1] Reference data")
    status, env = http("GET", "/customers", params={"is_active": "true", "per_page": 5})
    ok, data, err = unwrap(env)
    check("customers list reachable", ok, err)
    customer = data["items"][0]
    customer_id = customer["id"]

    status, env = http("GET", "/products", params={"per_page": 100})
    ok, data, err = unwrap(env)
    check("products list reachable", ok, err)
    products = {p["id"]: p for p in data["items"]}
    # Pick two in-stock, non-package variants with no min-price floor.
    candidates = [
        p for p in data["items"]
        if p.get("variant") and p["qty_on_hand"] >= 10 and not p["variant"]["is_package"]
    ]
    check("found in-stock test products", len(candidates) >= 2,
          "only {} candidates".format(len(candidates)))
    prod_a = candidates[0]
    prod_b = candidates[1]
    var_a = prod_a["variant"]["id"]
    var_b = prod_b["variant"]["id"]
    price_a = Decimal(str(prod_a["variant"]["retail_price"]))
    price_b = Decimal(str(prod_b["variant"]["retail_price"]))
    tax_a = Decimal(str(prod_a["tax_rate"]))
    tax_b = Decimal(str(prod_b["tax_rate"]))
    stock_a0 = Decimal(str(prod_a["qty_on_hand"]))
    stock_b0 = Decimal(str(prod_b["qty_on_hand"]))
    print("      customer={} variant_a={}({}) stock_a={} variant_b={}({}) stock_b={}".format(
        customer_id, var_a, prod_a["name"], stock_a0, var_b, prod_b["name"], stock_b0))

    status, env = http("GET", "/payment-methods")
    ok, pm_data, err = unwrap(env)
    check("payment-methods list reachable", ok, err)
    method_codes = [m["code"] for m in pm_data["items"]]

    # ------------------------------------------------------------------
    # Phase 2 — payment methods lifecycle
    # ------------------------------------------------------------------
    print("\n[2] Payment methods")
    check("5 payment methods seeded", pm_data["total"] == 5,
          "total={}".format(pm_data["total"]))
    check("methods sorted by sort_order",
          method_codes == sorted(method_codes, key=lambda c: next(
              m["sort_order"] for m in pm_data["items"] if m["code"] == c)))
    check("cash/card/transfer/account/gift_card present",
          set(method_codes) == {"cash", "card", "transfer", "account", "gift_card"},
          str(method_codes))

    status, env = http("PUT", "/payment-methods",
                       body={"code": "cash", "label": "Cash (EUR)"})
    ok, upd, err = unwrap(env)
    check("payment-method update (relabel)", ok and upd.get("label") == "Cash (EUR)", err)
    # revert
    status, env = http("PUT", "/payment-methods",
                       body={"code": "cash", "label": "Cash"})
    ok, upd, err = unwrap(env)
    check("payment-method relabel reverted", ok and upd.get("label") == "Cash", err)

    status, env = http("PUT", "/payment-methods", body={"code": "nope", "label": "X"})
    ok, _d, err = unwrap(env)
    check("update unknown method rejected", not ok and "not found" in (err or ""), err)

    status, env = http("PUT", "/payment-methods", body={"label": "X"})
    ok, _d, err = unwrap(env)
    check("update without code rejected", not ok and "code is required" in (err or ""), err)

    # ------------------------------------------------------------------
    # Phase 3 — sale creation
    # ------------------------------------------------------------------
    print("\n[3] Sale creation")
    created = []  # (sale_id, variant_id, qty) for cleanup

    # 3a. Sale with customer, single cash payment.
    qty_a = Decimal("2")
    sub_a, tax_a_tot, total_a = expected_cart_total([(qty_a, price_a, Decimal(0), tax_a)])
    status, env = http("POST", "/sales", body={
        "customer_id": customer_id,
        "items": [{"variant_id": var_a, "qty": float(qty_a)}],
        "payments": [{"method": "cash", "amount": money_str(total_a),
                      "tendered": money_str(total_a + 20)}],
        "note": "step12 validation sale",
        "idempotency_key": "step12-customer-001",
    })
    ok, sale, err = unwrap(env)
    check("sale with customer created", ok, err)
    if ok:
        created.append((sale["id"], var_a, qty_a))
        check("sale status completed", sale["status"] == "completed", sale["status"])
        check("sale number assigned", str(sale["number"]).startswith("SO-"), sale["number"])
        check("customer linked", sale["customer"] and sale["customer"]["id"] == customer_id,
              str(sale["customer"]))
        check("subtotal matches server math",
              Decimal(str(sale["subtotal"])) == sub_a,
              "{} vs {}".format(sale["subtotal"], sub_a))
        check("tax total matches server math",
              Decimal(str(sale["tax_total"])) == tax_a_tot,
              "{} vs {}".format(sale["tax_total"], tax_a_tot))
        check("total = subtotal + tax",
              Decimal(str(sale["total"])) == total_a,
              "{} vs {}".format(sale["total"], total_a))
        check("single item line", len(sale["items"]) == 1, str(len(sale["items"])))
        check("line qty correct", Decimal(str(sale["items"][0]["qty"])) == qty_a,
              str(sale["items"][0]["qty"]))
        check("payment recorded", len(sale["payments"]) == 1
              and sale["payments"][0]["method"] == "cash", str(sale["payments"]))
        check("change due computed",
              Decimal(str(sale["change_due"])) == Decimal("20.00"),
              str(sale["change_due"]))
        check("receipt generated", isinstance(sale.get("receipt"), dict)
              and sale["receipt"]["number"] == sale["number"], str(sale.get("receipt")))
        check("receipt has store info",
              bool(sale["receipt"]["store"]["name"]), str(sale["receipt"]["store"]))
        check("duplicate flag false", sale.get("duplicate") is False, str(sale.get("duplicate")))

    # 3b. Anonymous walk-in sale (no customer), card payment.
    qty_b = Decimal("1")
    sub_b, tax_b_tot, total_b = expected_cart_total([(qty_b, price_b, Decimal(0), tax_b)])
    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_b, "qty": float(qty_b)}],
        "payments": [{"method": "card", "amount": money_str(total_b)}],
    })
    ok, sale_wi, err = unwrap(env)
    check("walk-in sale created", ok, err)
    if ok:
        created.append((sale_wi["id"], var_b, qty_b))
        check("walk-in has no customer", sale_wi["customer"] is None, str(sale_wi["customer"]))
        check("walk-in total correct", Decimal(str(sale_wi["total"])) == total_b,
              str(sale_wi["total"]))

    # 3c. Split payments (cash + card) summing to the discounted total.
    qty_c = Decimal("3")
    sub_c, tax_c_tot, total_c = expected_cart_total(
        [(qty_c, price_a, Decimal(10), tax_a)])
    half = (total_c / 2).quantize(CENTS)
    other = total_c - half
    status, env = http("POST", "/sales", body={
        "customer_id": customer_id,
        "items": [{"variant_id": var_a, "qty": float(qty_c), "discount_pct": 10}],
        "payments": [
            {"method": "cash", "amount": money_str(half)},
            {"method": "card", "amount": money_str(other)},
        ],
        "idempotency_key": "step12-split-001",
    })
    ok, sale_split, err = unwrap(env)
    check("split-payment sale created", ok, err)
    if ok:
        created.append((sale_split["id"], var_a, qty_c))
        check("two payment lines", len(sale_split["payments"]) == 2,
              str(sale_split["payments"]))
        check("split total correct", Decimal(str(sale_split["total"])) == total_c,
              "{} vs {}".format(sale_split["total"], total_c))
        check("discount applied to line",
              Decimal(str(sale_split["items"][0]["discount_pct"])) == Decimal(10),
              str(sale_split["items"][0]["discount_pct"]))

    # 3d. Idempotency replay — same key returns the same sale, no double charge.
    stock_before_replay = None
    status, env = http("GET", "/products", params={"per_page": 100})
    _o, pdata, _e = unwrap(env)
    stock_before_replay = Decimal(str([p for p in pdata["items"] if p["id"] == prod_a["id"]][0]["qty_on_hand"]))
    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 1}],
        "payments": [{"method": "cash", "amount": money_str(
            expected_cart_total([(Decimal(1), price_a, Decimal(0), tax_a)])[2])}],
        "idempotency_key": "step12-idem-001",
    })
    ok, sale_idem1, err = unwrap(env)
    check("idempotent sale first call created", ok, err)
    if ok:
        created.append((sale_idem1["id"], var_a, Decimal(1)))
    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 1}],
        "payments": [{"method": "cash", "amount": money_str(
            expected_cart_total([(Decimal(1), price_a, Decimal(0), tax_a)])[2])}],
        "idempotency_key": "step12-idem-001",
    })
    ok, sale_idem2, err = unwrap(env)
    check("idempotent replay succeeds", ok, err)
    if ok and sale_idem1:
        check("replay returns same sale id", sale_idem2["id"] == sale_idem1["id"],
              "{} vs {}".format(sale_idem2["id"], sale_idem1["id"]))
        check("replay flagged duplicate", sale_idem2.get("duplicate") is True,
              str(sale_idem2.get("duplicate")))
    status, env = http("GET", "/products", params={"per_page": 100})
    _o, pdata, _e = unwrap(env)
    stock_after_replay = Decimal(str([p for p in pdata["items"] if p["id"] == prod_a["id"]][0]["qty_on_hand"]))
    check("idempotent replay did not double-charge stock",
          stock_before_replay - stock_after_replay == Decimal(1),
          "delta={}".format(stock_before_replay - stock_after_replay))

    # ------------------------------------------------------------------
    # Phase 4 — sale history & detail
    # ------------------------------------------------------------------
    print("\n[4] Sale history & detail")
    status, env = http("GET", "/sales", params={"per_page": 50})
    ok, lst, err = unwrap(env)
    check("sales list reachable", ok, err)
    if ok:
        numbers = [s["number"] for s in lst["items"]]
        check("list includes created sales",
              all(any(s["id"] == sid for s in lst["items"]) for sid, _v, _q in created),
              str(numbers))
        check("list item has item_count",
              all("item_count" in s for s in lst["items"]), "")
        check("pagination envelope present",
              {"total", "page", "per_page", "total_pages"} <= set(lst.keys()), str(lst.keys()))

    status, env = http("GET", "/sales", params={"status": "completed", "per_page": 50})
    ok, lst_c, err = unwrap(env)
    check("status filter works", ok and all(s["status"] == "completed" for s in lst_c["items"]),
          err)

    status, env = http("GET", "/sales", params={"customer_id": customer_id, "per_page": 50})
    ok, lst_cust, err = unwrap(env)
    check("customer filter works", ok and all(s["customer"] and s["customer"]["id"] == customer_id
                                              for s in lst_cust["items"]), err)

    if created:
        target_id = created[0][0]
        status, env = http("GET", "/sales", params={"id": target_id})
        ok, det_q, err = unwrap(env)
        check("detail via ?id= works", ok and det_q["id"] == target_id, err)

        status, env = http("GET", "/sales/{}".format(target_id))
        ok, det_u, err = unwrap(env)
        check("detail via URL item route works", ok and det_u.get("id") == target_id, err)

        status, env = http("GET", "/sales", params={"id": 999999})
        ok, _d, err = unwrap(env)
        check("detail of missing sale fails", not ok and "not found" in (err or ""), err)

    # ------------------------------------------------------------------
    # Phase 5 — cancellation reverses stock
    # ------------------------------------------------------------------
    print("\n[5] Sale cancellation")
    for sale_id, variant_id, qty in created:
        status, env = http("PUT", "/sales", body={"id": sale_id, "action": "cancel",
                                                  "reason": "step12 validation"})
        ok, canc, err = unwrap(env)
        check("cancel sale {}".format(sale_id), ok and canc.get("status") == "cancelled", err)

    # stock must be back to the original levels
    status, env = http("GET", "/products", params={"per_page": 100})
    _o, pdata, _e = unwrap(env)
    stock_a_now = Decimal(str([p for p in pdata["items"] if p["id"] == prod_a["id"]][0]["qty_on_hand"]))
    stock_b_now = Decimal(str([p for p in pdata["items"] if p["id"] == prod_b["id"]][0]["qty_on_hand"]))
    check("stock_a restored after cancellations", stock_a_now == stock_a0,
          "{} vs {}".format(stock_a_now, stock_a0))
    check("stock_b restored after cancellations", stock_b_now == stock_b0,
          "{} vs {}".format(stock_b_now, stock_b0))

    if created:
        status, env = http("PUT", "/sales", body={"id": created[0][0], "action": "cancel"})
        ok, _d, err = unwrap(env)
        check("double-cancel rejected", not ok and "already cancelled" in (err or ""), err)

    status, env = http("PUT", "/sales", body={"action": "cancel"})
    ok, _d, err = unwrap(env)
    check("cancel without id rejected", not ok and "id is required" in (err or ""), err)

    # ------------------------------------------------------------------
    # Phase 6 — server-side validation errors
    # ------------------------------------------------------------------
    print("\n[6] Validation errors")
    total_one = expected_cart_total([(Decimal(1), price_a, Decimal(0), tax_a)])[2]

    status, env = http("POST", "/sales", body={"items": [], "payments": []})
    ok, _d, err = unwrap(env)
    check("empty items rejected", not ok and "items" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 1}], "payments": []})
    ok, _d, err = unwrap(env)
    check("empty payments rejected", not ok and "payments" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 1}],
        "payments": [{"method": "cash", "amount": "1.00"}]})
    ok, _d, err = unwrap(env)
    check("payment total mismatch rejected", not ok and "does not match" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 1}],
        "payments": [{"method": "bitcoin", "amount": money_str(total_one)}]})
    ok, _d, err = unwrap(env)
    check("unknown payment method rejected", not ok and "not available" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 0}],
        "payments": [{"method": "cash", "amount": money_str(total_one)}]})
    ok, _d, err = unwrap(env)
    check("zero qty rejected", not ok and "qty" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": 999999, "qty": 1}],
        "payments": [{"method": "cash", "amount": money_str(total_one)}]})
    ok, _d, err = unwrap(env)
    check("unknown variant rejected", not ok and "not found" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 100000}],
        "payments": [{"method": "cash", "amount": money_str(
            expected_cart_total([(Decimal(100000), price_a, Decimal(0), tax_a)])[2])}]})
    ok, _d, err = unwrap(env)
    check("insufficient stock rejected", not ok and "insufficient stock" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 1}],
        "payments": [{"method": "account", "amount": money_str(total_one)}]})
    ok, _d, err = unwrap(env)
    check("account payment without customer rejected",
          not ok and "require a customer" in (err or ""), err)

    status, env = http("POST", "/sales", body={
        "items": [{"variant_id": var_a, "qty": 1, "unit_price": -5}],
        "payments": [{"method": "cash", "amount": money_str(total_one)}]})
    ok, _d, err = unwrap(env)
    check("negative unit_price rejected", not ok, err)

    status, env = http("DELETE", "/sales", body={"id": created[0][0] if created else 1})
    check("DELETE not allowed", env.get("success") is False
          and "Method not allowed" in (env.get("error") or ""), str(env.get("error")))

    # ------------------------------------------------------------------
    # Summary
    # ------------------------------------------------------------------
    print("\n=== Results: {} passed, {} failed ===".format(PASSED, FAILED))
    if FAILURES:
        print("Failed checks:")
        for name in FAILURES:
            print("  - {}".format(name))
        return 1
    print("All Step 12 checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())