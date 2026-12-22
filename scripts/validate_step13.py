#!/usr/bin/env python3
"""
Step 13 validation — Point of Sale frontend wiring (Task #13).

Replays the EXACT request sequence the rewritten POS screen performs against
the live backend, proving the frontend contract end to end:

  * payment-methods registry (POS tender dropdown source, sorted, active)
  * categories (category chip source) and products (grid source, with
    variant, availability and the photographed tool images)
  * a full checkout exactly as the UI sends it: two lines (one with a 10%
    line discount), split cash+card payments with tendered cash, a customer,
    and an idempotency key
  * the client-side money mirror (banker's rounding, discount first, VAT on
    top) matches the server totals to the cent
  * receipt payload completeness (store, items, payments, change_due)
  * idempotent replay (the dialog retry path) returns the original sale
    without charging stock twice
  * the error paths the UI surfaces verbatim: payment-sum mismatch and
    on-account payment without a customer
  * cancellation restores stock (the sale is cleaned up)

Run:  python3 scripts/validate_step13.py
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
    """Exact mirror of the frontend saleLineMath / backend _line_totals."""
    gross = Decimal(str(qty)) * Decimal(str(unit_price))
    line_sub = q(gross * (1 - Decimal(str(discount_pct)) / 100))
    discount_amount = q(gross * Decimal(str(discount_pct)) / 100)
    line_tax = q(line_sub * Decimal(str(tax_rate)) / 100)
    return line_sub, discount_amount, line_tax, line_sub + line_tax


def available_for(product_id):
    """Read a product's availability through the same list call the grid uses."""
    status, envelope = http("GET", "/products", params={"per_page": 100})
    ok, data, error = unwrap(envelope)
    if not ok:
        return None
    for item in data.get("items", []):
        if item.get("id") == product_id:
            return item.get("available")
    return None


def main():
    print("== Step 13: POS frontend wiring validation ==")

    # ------------------------------------------------------------------
    # Phase 1 — data sources the POS screens render from
    # ------------------------------------------------------------------
    print("\n[1] POS data sources")

    status, envelope = http("GET", "/payment-methods")
    ok, data, error = unwrap(envelope)
    check("payment-methods responds", ok, error or "")
    methods = data.get("items", []) if ok else []
    check("payment-methods has the seeded registry", len(methods) == 5,
          "got {}".format(len(methods)))
    codes = [m.get("code") for m in methods]
    check("methods sorted by sort_order (cash first)",
          codes == ["cash", "card", "transfer", "account", "gift_card"],
          str(codes))
    check("all seeded methods active", all(m.get("is_active") for m in methods))
    transfer = next((m for m in methods if m.get("code") == "transfer"), {})
    check("transfer requires a reference", transfer.get("requires_reference") is True)

    status, envelope = http("GET", "/categories")
    ok, data, error = unwrap(envelope)
    check("categories respond (chip row)", ok, error or "")
    check("categories non-empty", ok and len(data.get("items", [])) > 0)

    status, envelope = http("GET", "/products",
                            params={"per_page": 48, "sort": "name"})
    ok, data, error = unwrap(envelope)
    check("products respond (grid)", ok, error or "")
    items = data.get("items", []) if ok else []
    check("grid returns products", len(items) > 0)
    with_variant = [p for p in items if p.get("variant")]
    check("grid products carry sellable variants", len(with_variant) == len(items))
    imaged = [p for p in items if p.get("image_url")]
    check("photographed tool images present in grid", len(imaged) >= 10,
          "only {} imaged".format(len(imaged)))

    # Pick two in-stock products for the cart.
    candidates = [p for p in items
                  if p.get("variant") and (p.get("available") or 0) >= 5]
    check("at least two in-stock products for checkout", len(candidates) >= 2)
    if len(candidates) < 2:
        print("\nABORT: not enough stock to run the checkout flow")
        return 1
    product_a, product_b = candidates[0], candidates[1]
    variant_a, variant_b = product_a["variant"], product_b["variant"]
    price_a = Decimal(str(variant_a["retail_price"]))
    price_b = Decimal(str(variant_b["retail_price"]))
    tax_a = Decimal(str(product_a.get("tax_rate") or 22))
    tax_b = Decimal(str(product_b.get("tax_rate") or 22))

    # ------------------------------------------------------------------
    # Phase 2 — checkout exactly as the UI sends it
    # ------------------------------------------------------------------
    print("\n[2] Checkout (UI payload: discount line + split payments)")

    stock_a_before = available_for(product_a["id"])
    stock_b_before = available_for(product_b["id"])
    check("stock readable before sale",
          stock_a_before is not None and stock_b_before is not None)

    qty_a, disc_a = 2, Decimal("10")
    qty_b = 1
    sub_a, disc_amt_a, tax_amt_a, total_a = line_math(qty_a, price_a, disc_a, tax_a)
    sub_b, disc_amt_b, tax_amt_b, total_b = line_math(qty_b, price_b, 0, tax_b)
    exp_subtotal = sub_a + sub_b
    exp_discount = disc_amt_a + disc_amt_b
    exp_tax = tax_amt_a + tax_amt_b
    exp_total = exp_subtotal + exp_tax

    idem_key = "pos-ui-{}".format(uuid.uuid4())
    # Genuine split: half cash (tendered 50 when small enough for change),
    # remainder by card — exactly what the PaymentDialog produces.
    cash_amt = q(exp_total / 2)
    card_amt = exp_total - cash_amt
    cash_tendered = cash_amt if cash_amt >= 50 else Decimal("50")
    sale_body = {
        "items": [
            {"variant_id": variant_a["id"], "qty": qty_a,
             "unit_price": float(price_a), "discount_pct": float(disc_a),
             "tax_rate": float(tax_a)},
            {"variant_id": variant_b["id"], "qty": qty_b,
             "unit_price": float(price_b), "discount_pct": 0,
             "tax_rate": float(tax_b)},
        ],
        "payments": [
            {"method": "cash", "amount": float(cash_amt),
             "tendered": float(cash_tendered)},
            {"method": "card", "amount": float(card_amt)},
        ],
        "customer_id": 5,
        "idempotency_key": idem_key,
    }
    status, envelope = http("POST", "/sales", body=sale_body)
    ok, sale, error = unwrap(envelope)
    check("sale created", ok, error or "")
    if not ok:
        print("\nABORT: sale creation failed")
        return 1

    check("sale number format", sale.get("number", "").startswith("SO-"),
          sale.get("number"))
    check("server total matches client mirror exactly",
          Decimal(str(sale.get("total"))) == exp_total,
          "server {} vs client {}".format(sale.get("total"), exp_total))
    check("server subtotal matches client mirror",
          Decimal(str(sale.get("subtotal"))) == exp_subtotal)
    check("server discount_total matches client mirror",
          Decimal(str(sale.get("discount_total"))) == exp_discount)
    check("server tax_total matches client mirror",
          Decimal(str(sale.get("tax_total"))) == exp_tax)
    check("sale attached to customer",
          (sale.get("customer") or {}).get("id") == 5)
    check("sale not flagged duplicate", sale.get("duplicate") is False)

    payments = sale.get("payments", [])
    check("split payments recorded (cash + card)", len(payments) == 2)
    if len(payments) == 2:
        check("cash payment amount",
              Decimal(str(payments[0].get("amount"))) == cash_amt,
              str(payments[0]))
        check("card payment amount",
              Decimal(str(payments[1].get("amount"))) == card_amt,
              str(payments[1]))
        check("tendered recorded",
              Decimal(str(payments[0].get("tendered") or 0)) == cash_tendered)
    check("change_due = tendered - cash amount",
          Decimal(str(sale.get("change_due"))) == cash_tendered - cash_amt,
          str(sale.get("change_due")))

    receipt = sale.get("receipt") or {}
    check("receipt present", bool(receipt))
    check("receipt has store name", bool((receipt.get("store") or {}).get("name")))
    check("receipt item count", len(receipt.get("items", [])) == 2)
    check("receipt total matches", Decimal(str(receipt.get("total"))) == exp_total)
    check("receipt change_due matches",
          Decimal(str(receipt.get("change_due"))) == cash_tendered - cash_amt)

    stock_a_after = available_for(product_a["id"])
    stock_b_after = available_for(product_b["id"])
    check("stock decremented for line A",
          stock_a_after == stock_a_before - qty_a,
          "{} -> {}".format(stock_a_before, stock_a_after))
    check("stock decremented for line B",
          stock_b_after == stock_b_before - qty_b,
          "{} -> {}".format(stock_b_before, stock_b_after))

    # ------------------------------------------------------------------
    # Phase 3 — idempotent replay (dialog retry path)
    # ------------------------------------------------------------------
    print("\n[3] Idempotent replay (retry path)")

    status, envelope = http("POST", "/sales", body=sale_body)
    ok, replay, error = unwrap(envelope)
    check("replay succeeds", ok, error or "")
    if ok:
        check("replay flagged duplicate", replay.get("duplicate") is True)
        check("replay returns the same sale id", replay.get("id") == sale.get("id"))
        check("replay total unchanged",
              Decimal(str(replay.get("total"))) == exp_total)
    stock_a_replay = available_for(product_a["id"])
    check("replay did not charge stock again",
          stock_a_replay == stock_a_after,
          "{} vs {}".format(stock_a_after, stock_a_replay))

    # ------------------------------------------------------------------
    # Phase 4 — error paths the UI surfaces verbatim
    # ------------------------------------------------------------------
    print("\n[4] Validation errors surfaced by the UI")

    status, envelope = http("GET", "/sales", params={"per_page": 1})
    _, list_data, _ = unwrap(envelope)
    sales_before = list_data.get("total") if isinstance(list_data, dict) else None

    bad_sum = dict(sale_body)
    bad_sum["payments"] = [{"method": "cash", "amount": 1.0}]
    bad_sum["idempotency_key"] = "pos-ui-badsum-{}".format(uuid.uuid4())
    status, envelope = http("POST", "/sales", body=bad_sum)
    ok, _, error = unwrap(envelope)
    check("payment-sum mismatch rejected", not ok)
    check("payment-sum error message",
          bool(error) and "does not match the sale total" in error, str(error))

    bad_account = dict(sale_body)
    bad_account["payments"] = [{"method": "account", "amount": float(exp_total)}]
    bad_account["customer_id"] = None
    bad_account["idempotency_key"] = "pos-ui-badacct-{}".format(uuid.uuid4())
    status, envelope = http("POST", "/sales", body=bad_account)
    ok, _, error = unwrap(envelope)
    check("on-account without customer rejected", not ok)
    check("on-account error message",
          bool(error) and "account payments require a customer" in error,
          str(error))

    status, envelope = http("GET", "/sales", params={"per_page": 1})
    _, list_data2, _ = unwrap(envelope)
    check("rejected checkouts created no sales",
          list_data2.get("total") == sales_before,
          "{} vs {}".format(sales_before, list_data2.get("total") if isinstance(list_data2, dict) else None))

    # ------------------------------------------------------------------
    # Phase 5 — cleanup: cancel the sale, stock restored
    # ------------------------------------------------------------------
    print("\n[5] Cancellation restores stock")

    status, envelope = http("PUT", "/sales",
                            body={"id": sale.get("id"), "action": "cancel",
                                  "reason": "step13 validation cleanup"})
    ok, cancelled, error = unwrap(envelope)
    check("sale cancelled", ok, error or "")
    check("status is cancelled", cancelled.get("status") == "cancelled")

    stock_a_final = available_for(product_a["id"])
    stock_b_final = available_for(product_b["id"])
    check("stock A restored", stock_a_final == stock_a_before,
          "{} vs {}".format(stock_a_before, stock_a_final))
    check("stock B restored", stock_b_final == stock_b_before,
          "{} vs {}".format(stock_b_before, stock_b_final))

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