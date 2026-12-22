#!/usr/bin/env python3
"""Step 10 HTTP validation: v1/customers and v1/suppliers full lifecycle."""
import json
import urllib.request
import urllib.error

BASE = "http://localhost:5173/api/my/v1"


def call(method, path, body=None):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())


def check(label, cond, detail=""):
    status = "PASS" if cond else "FAIL"
    print(f"[{status}] {label}" + (f" — {detail}" if detail and not cond else ""))
    if not cond:
        raise SystemExit(1)


# ---------------------------------------------------------------- customers
print("== CUSTOMERS ==")

s, r = call("GET", "/customers?per_page=5&sort=name&order=asc")
check("list default 200", s == 200 and r["success"])
items = r["data"]["items"]
check("list items shape", all(
    k in items[0] for k in
    ("id", "code", "name", "customer_type", "email", "phone", "vat_number",
     "credit_limit", "balance", "tax_rate_default", "notes", "is_active",
     "sales_count", "total_spent", "created_at")
), str(sorted(items[0].keys())) if items else "no items")
print(f"     total={r['data']['total']} page={r['data']['page']} "
      f"per_page={r['data']['per_page']} total_pages={r['data']['total_pages']}")

s, r = call("GET", "/customers?q=a&per_page=3")
check("list q search", s == 200 and r["success"])

s, r = call("GET", "/customers?customer_type=trade&per_page=5")
check("list customer_type filter", s == 200 and r["success"]
      and all(i["customer_type"] == "trade" for i in r["data"]["items"]))

s, r = call("GET", "/customers?customer_type=bogus")
check("list bad customer_type rejected", r["success"] is False
      and "customer_type must be" in r["error"], r.get("error", ""))

s, r = call("GET", "/customers?page=2&per_page=2")
check("list pagination page 2", s == 200 and r["success"]
      and r["data"]["page"] == 2 and len(r["data"]["items"]) <= 2)

# create
payload = {
    "name": "Step10 Validation Customer",
    "customer_type": "trade",
    "vat_number": "IT12345678901",
    "email": "step10@example.com",
    "phone": "+39 030 1234567",
    "credit_limit": 500,
    "tax_rate_default": 22,
    "notes": "Step 10 validation record",
    "contacts": [
        {"name": "Mario Rossi", "role": "Owner", "email": "mario@example.com",
         "phone": "+39 333 1112222", "is_primary": True},
        {"name": "Second Contact", "is_primary": True},
    ],
    "addresses": [
        {"address_type": "billing", "line1": "Via Roma 1", "city": "Brescia",
         "postal_code": "25121", "country": "IT", "is_primary": True},
        {"address_type": "shipping", "line1": "Via Milano 2", "city": "Milano",
         "postal_code": "20121", "is_primary": True},
    ],
}
s, r = call("POST", "/customers", payload)
check("create customer", s == 200 and r["success"] and r["data"].get("id"),
      json.dumps(r))
cid = r["data"]["id"]
ccode = r["data"]["code"]
check("auto code CUS- prefix", ccode.startswith("CUS-"), ccode)

# validation errors on create
s, r = call("POST", "/customers", {"customer_type": "retail"})
check("create missing name rejected", r["success"] is False
      and r["error"] == "name is required", r.get("error", ""))
s, r = call("POST", "/customers", {"name": "Bad Email", "email": "not-an-email"})
check("create bad email rejected", r["success"] is False
      and "email is not valid" in r["error"], r.get("error", ""))
s, r = call("POST", "/customers", {"name": "Bad Type", "customer_type": "vip"})
check("create bad customer_type rejected", r["success"] is False
      and "customer_type must be" in r["error"], r.get("error", ""))
s, r = call("POST", "/customers", {"name": "Neg Credit", "credit_limit": -5})
check("create negative credit_limit rejected", r["success"] is False
      and "credit_limit must be >= 0" in r["error"], r.get("error", ""))
s, r = call("POST", "/customers", {"name": "Bad Tax", "tax_rate_default": 150})
check("create bad tax_rate rejected", r["success"] is False
      and "tax_rate_default must be between 0 and 100" in r["error"],
      r.get("error", ""))
s, r = call("POST", "/customers", {"name": "Bad Contact",
                                   "contacts": [{"role": "no name"}]})
check("create contact without name rejected", r["success"] is False
      and "contact name is required" in r["error"], r.get("error", ""))
s, r = call("POST", "/customers", {"name": "Bad Address",
                                   "addresses": [{"line1": "Via Roma 1"}]})
check("create address without city rejected", r["success"] is False
      and "address city is required" in r["error"], r.get("error", ""))
s, r = call("POST", "/customers", {"name": "Dup Code", "code": ccode})
check("create duplicate code rejected", r["success"] is False
      and "customer code already exists" in r["error"], r.get("error", ""))

# detail
s, r = call("GET", f"/customers?id={cid}")
check("detail 200", s == 200 and r["success"], json.dumps(r)[:200])
d = r["data"]
check("detail fields", d["name"] == payload["name"]
      and d["customer_type"] == "trade"
      and d["credit_limit"] == 500
      and d["tax_rate_default"] == 22.0
      and d["notes"] == "Step 10 validation record"
      and d["available_credit"] == 500.0, json.dumps(d)[:300])
check("detail contacts", len(d["contacts"]) == 2
      and d["contacts"][0]["is_primary"] is True
      and d["contacts"][0]["name"] == "Mario Rossi"
      and d["contacts"][1]["is_primary"] is False,
      json.dumps(d["contacts"]))
check("detail addresses", len(d["addresses"]) == 2
      and {a["address_type"] for a in d["addresses"]} == {"billing", "shipping"}
      and sum(1 for a in d["addresses"] if a["is_primary"]) == 1,
      json.dumps(d["addresses"]))
check("detail stats keys", set(d["stats"]) ==
      {"sales_count", "total_spent", "returns_count", "returns_total"})
check("detail recent_sales list", isinstance(d["recent_sales"], list))

s, r = call("GET", "/customers?id=999999")
check("detail missing rejected", r["success"] is False
      and r["error"] == "customer not found", r.get("error", ""))

# update: change fields + replace contacts
s, r = call("PUT", "/customers", {
    "id": cid,
    "name": "Step10 Validation Customer Updated",
    "credit_limit": 750,
    "notes": "updated notes",
    "contacts": [{"name": "Only Contact", "email": "only@example.com"}],
})
check("update customer", s == 200 and r["success"] and r["data"]["updated"],
      json.dumps(r))

s, r = call("GET", f"/customers?id={cid}")
d = r["data"]
check("update persisted", d["name"] == "Step10 Validation Customer Updated"
      and d["credit_limit"] == 750.0 and d["notes"] == "updated notes"
      and len(d["contacts"]) == 1
      and d["contacts"][0]["name"] == "Only Contact",
      json.dumps(d["contacts"]))

s, r = call("PUT", f"/customers/{cid}", {"customer_type": "x"})
check("update bad customer_type rejected (URL item route)", r["success"] is False
      and "customer_type must be" in r["error"], r.get("error", ""))

# archive / restore
s, r = call("DELETE", f"/customers/{cid}")
check("archive customer (URL item route)", s == 200 and r["success"] and r["data"]["archived"],
      json.dumps(r))
s, r = call("GET", f"/customers?include_archived=true&per_page=100")
ids = [i["id"] for i in r["data"]["items"]]
check("archived visible with include_archived", cid in ids)
s, r = call("GET", "/customers?per_page=100")
ids = [i["id"] for i in r["data"]["items"]]
check("archived hidden by default", cid not in ids)

s, r = call("PUT", "/customers", {"id": cid, "restore": True})
check("restore customer", s == 200 and r["success"] and r["data"]["restored"],
      json.dumps(r))
s, r = call("GET", f"/customers?id={cid}")
check("restored detail active", r["success"] and r["data"]["is_archived"] is False)

# cleanup: archive the test record
s, r = call("DELETE", f"/customers?id={cid}")
check("cleanup archive test customer", r["success"] and r["data"]["archived"])

# ---------------------------------------------------------------- suppliers
print("== SUPPLIERS ==")

s, r = call("GET", "/suppliers?per_page=5&sort=name&order=asc")
check("list default 200", s == 200 and r["success"])
items = r["data"]["items"]
check("list items shape", all(
    k in items[0] for k in
    ("id", "code", "name", "email", "phone", "vat_number", "payment_terms",
     "lead_time_days", "notes", "is_active", "po_count", "total_purchased",
     "product_count", "created_at")
), str(sorted(items[0].keys())) if items else "no items")
print(f"     total={r['data']['total']}")

s, r = call("GET", "/suppliers?q=a&per_page=3")
check("list q search", s == 200 and r["success"])

s, r = call("GET", "/suppliers?sort=purchased&order=desc&per_page=5")
check("list sort purchased", s == 200 and r["success"])

payload = {
    "name": "Step10 Validation Supplier",
    "vat_number": "IT09876543210",
    "email": "orders@step10sup.example.com",
    "phone": "+39 030 9998888",
    "payment_terms": "30 days",
    "lead_time_days": 7,
    "notes": "Step 10 validation supplier",
    "contacts": [
        {"name": "Anna Bianchi", "role": "Sales", "email": "anna@example.com",
         "is_primary": True},
    ],
    "addresses": [
        {"address_type": "billing", "line1": "Corso Italia 5", "city": "Brescia",
         "postal_code": "25122", "is_primary": True},
    ],
}
s, r = call("POST", "/suppliers", payload)
check("create supplier", s == 200 and r["success"] and r["data"].get("id"),
      json.dumps(r))
sid = r["data"]["id"]
scode = r["data"]["code"]
check("auto code SUP- prefix", scode.startswith("SUP-"), scode)

s, r = call("POST", "/suppliers", {"name": "Bad Lead", "lead_time_days": -1})
check("create negative lead_time rejected", r["success"] is False
      and "lead_time_days must be >= 0" in r["error"], r.get("error", ""))
s, r = call("POST", "/suppliers", {"name": "Bad Terms", "payment_terms": "x" * 101})
check("create long payment_terms rejected", r["success"] is False
      and "payment_terms is too long" in r["error"], r.get("error", ""))
s, r = call("POST", "/suppliers", {"name": "Dup Sup", "code": scode})
check("create duplicate supplier code rejected", r["success"] is False
      and "supplier code already exists" in r["error"], r.get("error", ""))

s, r = call("GET", f"/suppliers?id={sid}")
check("detail 200", s == 200 and r["success"], json.dumps(r)[:200])
d = r["data"]
check("detail fields", d["name"] == payload["name"]
      and d["payment_terms"] == "30 days"
      and d["lead_time_days"] == 7
      and d["notes"] == "Step 10 validation supplier", json.dumps(d)[:300])
check("detail contacts", len(d["contacts"]) == 1
      and d["contacts"][0]["name"] == "Anna Bianchi")
check("detail addresses", len(d["addresses"]) == 1
      and d["addresses"][0]["city"] == "Brescia")
check("detail stats keys", set(d["stats"]) ==
      {"po_count", "total_purchased", "open_pos", "product_count"})
check("detail recent_pos list", isinstance(d["recent_pos"], list))
check("detail receipts list", isinstance(d["receipts"], list))
check("detail products list", isinstance(d["products"], list))

s, r = call("GET", "/suppliers?id=999999")
check("detail missing rejected", r["success"] is False
      and r["error"] == "supplier not found", r.get("error", ""))

s, r = call("PUT", "/suppliers", {
    "id": sid,
    "name": "Step10 Validation Supplier Updated",
    "lead_time_days": 14,
    "notes": "updated supplier notes",
})
check("update supplier", s == 200 and r["success"] and r["data"]["updated"],
      json.dumps(r))
s, r = call("GET", f"/suppliers?id={sid}")
d = r["data"]
check("update persisted", d["name"] == "Step10 Validation Supplier Updated"
      and d["lead_time_days"] == 14
      and d["notes"] == "updated supplier notes")

s, r = call("DELETE", f"/suppliers?id={sid}")
check("archive supplier", s == 200 and r["success"] and r["data"]["archived"],
      json.dumps(r))
s, r = call("GET", "/suppliers?per_page=100")
check("archived supplier hidden by default",
      sid not in [i["id"] for i in r["data"]["items"]])
s, r = call("PUT", "/suppliers", {"id": sid, "restore": True})
check("restore supplier", s == 200 and r["success"] and r["data"]["restored"],
      json.dumps(r))
s, r = call("DELETE", f"/suppliers?id={sid}")
check("cleanup archive test supplier", r["success"] and r["data"]["archived"])

# seeded supplier detail sanity (history/associations on real data)
s, r = call("GET", "/suppliers?per_page=1")
if r["success"] and r["data"]["items"]:
    seed_id = r["data"]["items"][0]["id"]
    s, r = call("GET", f"/suppliers?id={seed_id}")
    d = r["data"]
    check("seeded supplier detail", r["success"]
          and isinstance(d["stats"], dict)
          and isinstance(d["recent_pos"], list)
          and isinstance(d["products"], list),
          json.dumps(d)[:200])
    print(f"     seeded supplier #{seed_id} {d['name']!r}: "
          f"po_count={d['stats']['po_count']} "
          f"total_purchased={d['stats']['total_purchased']} "
          f"products={d['stats']['product_count']}")

print("\nALL STEP 10 CHECKS PASSED")