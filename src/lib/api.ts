/**
 * Typed client for the TrueERP OpenServerless actions.
 *
 * Every endpoint returns the platform envelope
 *   {"success": true, "data": {...}, "error": null}
 * (possibly wrapped once more in a "body" key by the generated web-action
 * wrapper). `apiFetch` normalizes both shapes, throws on application-level
 * errors, and resolves to the inner `data` payload.
 *
 * All URLs are relative `/api/my/...` so the browser keeps its current origin.
 */

export interface ApiCategory {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  sort_order?: number;
  product_count?: number;
}

export interface ApiBrand {
  id: number;
  name: string;
  country: string | null;
  website: string | null;
  is_active?: boolean;
  product_count: number;
}

export interface ApiUnit {
  id: number;
  code: string;
  name: string;
  kind: string;
  decimals: number;
}

export interface ApiUom {
  code: string;
  name: string;
  decimals?: number;
}

export interface ApiBarcode {
  id: number;
  code: string;
  symbology: string;
  is_primary: boolean;
  label: string | null;
  status: string;
  created_at?: string | null;
  variant_id?: number;
  sku?: string;
  product_id?: number;
  product_name?: string;
  retail_price?: number;
}

export type AltCodeKind = "manufacturer" | "supplier" | "internal";

export interface ApiAltCode {
  id?: number;
  code: string;
  kind: AltCodeKind;
  label: string | null;
}

export interface ApiVariant {
  id: number;
  sku: string;
  retail_price: number;
  cost_price: number;
  min_price: number | null;
  is_package: boolean;
  pack_qty: number;
  shelf_location: string | null;
  reorder_point: number;
  is_active?: boolean;
  uom: ApiUom | null;
  qty_on_hand?: number;
  qty_reserved?: number;
  available?: number;
  barcodes?: ApiBarcode[];
  alt_codes?: ApiAltCode[];
}

export interface ApiProduct {
  id: number;
  name: string;
  description: string | null;
  tax_rate: number;
  is_sample_data: boolean;
  is_active: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at?: string | null;
  category: { id: number; name: string; slug: string };
  brand: { id: number; name: string; country?: string | null } | null;
  variant: ApiVariant | null;
  qty_on_hand: number;
  qty_reserved: number;
  available: number;
  image_url: string | null;
  barcode: string | null;
}

export interface ApiProductImage {
  id: number;
  url: string;
  alt_text: string | null;
  sort_order: number;
  is_primary: boolean;
}

export interface ApiProductDetail {
  id: number;
  name: string;
  description: string | null;
  tax_rate: number;
  is_sample_data: boolean;
  is_active: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string | null;
  category: { id: number; name: string; slug: string };
  brand: { id: number; name: string; country?: string | null } | null;
  variants: ApiVariant[];
  images: ApiProductImage[];
}

export interface BarcodeLookupResult {
  product_id: number;
  product_name: string;
  category: { name: string; slug: string };
  brand: string | null;
  tax_rate: number;
  image_url: string | null;
  matched_code: string;
  match_type: "barcode" | "alt_code";
  symbology?: string;
  variant: {
    id: number;
    sku: string;
    retail_price: number;
    cost_price: number;
    min_price: number | null;
    is_package: boolean;
    pack_qty: number;
    available: number;
  };
}

export interface ApiDiscountRule {
  id: number;
  name: string;
  description: string | null;
  kind: "percent" | "fixed";
  amount: number;
  min_qty: number;
  category_id: number | null;
  category_name: string | null;
  brand_id: number | null;
  brand_name: string | null;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  per_page: number;
  total_pages: number;
}

export interface ProductListParams {
  q?: string;
  barcode?: string;
  category?: string | number;
  brand?: string | number;
  in_stock?: boolean;
  include_archived?: boolean;
  sort?: "name" | "price" | "stock" | "created" | "updated";
  order?: "asc" | "desc";
  page?: number;
  per_page?: number;
}

export interface ProductInput {
  name: string;
  description?: string | null;
  category_id: number;
  brand_id?: number | null;
  tax_rate?: number;
  sku?: string;
  uom_id?: number;
  cost_price?: number;
  retail_price?: number;
  min_price?: number | null;
  is_package?: boolean;
  pack_qty?: number;
  reorder_point?: number;
  shelf_location?: string | null;
  stock?: number;
  barcode?: string | null;
  symbology?: string;
  image_url?: string | null;
  alt_codes?: { code: string; kind?: AltCodeKind; label?: string | null }[];
}

// ---------------------------------------------------------------------------
// Customers & suppliers (v1/customers, v1/suppliers)
// ---------------------------------------------------------------------------

export type CustomerType = "retail" | "trade" | "contractor";
export type AddressType = "billing" | "shipping" | "physical" | "legal";

export interface ApiContact {
  id?: number;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
}

export interface ApiAddress {
  id?: number;
  address_type: AddressType;
  line1: string;
  line2: string | null;
  city: string;
  postal_code: string;
  country: string;
  is_primary: boolean;
}

export interface ApiCustomer {
  id: number;
  code: string;
  name: string;
  customer_type: CustomerType;
  email: string | null;
  phone: string | null;
  vat_number: string | null;
  credit_limit: number;
  balance: number;
  tax_rate_default: number;
  notes: string | null;
  is_active: boolean;
  is_archived: boolean;
  sales_count: number;
  total_spent: number;
  created_at: string;
  updated_at: string | null;
}

export interface ApiCustomerSale {
  id: number;
  number: string;
  sold_at: string;
  status: string;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  total: number;
  item_count: number;
}

export interface ApiCustomerDetail extends ApiCustomer {
  available_credit: number;
  contacts: ApiContact[];
  addresses: ApiAddress[];
  stats: {
    sales_count: number;
    total_spent: number;
    returns_count: number;
    returns_total: number;
  };
  recent_sales: ApiCustomerSale[];
}

export interface ApiSupplier {
  id: number;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  vat_number: string | null;
  payment_terms: string | null;
  lead_time_days: number | null;
  notes: string | null;
  is_active: boolean;
  is_archived: boolean;
  po_count: number;
  total_purchased: number;
  product_count: number;
  created_at: string;
  updated_at: string | null;
}

export interface ApiSupplierPo {
  id: number;
  number: string;
  ordered_at: string;
  expected_date: string | null;
  status: string;
  subtotal: number;
  tax_total: number;
  total: number;
  item_count: number;
}

export interface ApiSupplierReceipt {
  id: number;
  number: string;
  received_at: string;
  status: string;
  purchase_order_id: number | null;
  note: string | null;
}

export interface ApiSupplierProduct {
  variant_id: number;
  product_id: number;
  product_name: string;
  sku: string;
  times_ordered: number;
  total_qty_ordered: number;
  total_qty_received: number;
  latest_unit_cost: number;
  last_ordered_at: string | null;
}

export interface ApiSupplierDetail extends ApiSupplier {
  contacts: ApiContact[];
  addresses: ApiAddress[];
  stats: {
    po_count: number;
    total_purchased: number;
    open_pos: number;
    product_count: number;
  };
  recent_pos: ApiSupplierPo[];
  receipts: ApiSupplierReceipt[];
  products: ApiSupplierProduct[];
}

export interface CustomerListParams {
  q?: string;
  customer_type?: CustomerType;
  is_active?: boolean;
  include_archived?: boolean;
  sort?: "name" | "code" | "created" | "spent" | "balance";
  order?: "asc" | "desc";
  page?: number;
  per_page?: number;
}

export interface SupplierListParams {
  q?: string;
  is_active?: boolean;
  include_archived?: boolean;
  sort?: "name" | "code" | "created" | "purchased";
  order?: "asc" | "desc";
  page?: number;
  per_page?: number;
}

export interface ContactInput {
  name: string;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  is_primary?: boolean;
}

export interface AddressInput {
  address_type?: AddressType;
  line1: string;
  line2?: string | null;
  city: string;
  postal_code: string;
  country?: string | null;
  is_primary?: boolean;
}

export interface CustomerInput {
  name: string;
  code?: string;
  customer_type?: CustomerType;
  email?: string | null;
  phone?: string | null;
  vat_number?: string | null;
  credit_limit?: number;
  balance?: number;
  tax_rate_default?: number;
  notes?: string | null;
  is_active?: boolean;
  contacts?: ContactInput[];
  addresses?: AddressInput[];
}

export interface SupplierInput {
  name: string;
  code?: string;
  email?: string | null;
  phone?: string | null;
  vat_number?: string | null;
  payment_terms?: string | null;
  lead_time_days?: number | null;
  notes?: string | null;
  is_active?: boolean;
  contacts?: ContactInput[];
  addresses?: AddressInput[];
}

// ---------------------------------------------------------------------------
// Sales & payment methods (v1/sales, v1/payment-methods)
// ---------------------------------------------------------------------------

/** One configurable tender from the payment_methods registry. */
export interface ApiPaymentMethod {
  code: string;
  label: string;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  requires_reference: boolean;
  created_at?: string;
  updated_at?: string | null;
}

export interface SaleItemInput {
  variant_id: number;
  qty: number;
  /** Optional override; the server defaults to the variant retail price. */
  unit_price?: number;
  /** Line discount percent (0-100). */
  discount_pct?: number;
  /** Optional override; the server defaults to the product tax rate. */
  tax_rate?: number;
}

export interface SalePaymentInput {
  method: string;
  amount: number;
  /** Cash tendered (drives change_due); must be >= amount. */
  tendered?: number | null;
  reference?: string | null;
}

export interface SaleInput {
  items: SaleItemInput[];
  payments: SalePaymentInput[];
  customer_id?: number | null;
  warehouse_id?: number | null;
  note?: string | null;
  /** Retried checkouts with the same key return the original sale. */
  idempotency_key?: string | null;
}

export interface ApiSaleItem {
  id: number;
  variant_id: number;
  product_name: string;
  sku: string;
  qty: number;
  unit_price: number;
  discount_pct: number;
  tax_rate: number;
  line_subtotal: number;
  line_tax: number;
  line_total: number;
  unit: string;
  unit_name: string;
}

export interface ApiSalePayment {
  id: number;
  method: string;
  amount: number;
  tendered: number | null;
  reference: string | null;
  paid_at: string | null;
}

export interface ApiSaleReceiptItem {
  product_name: string;
  sku: string;
  qty: number;
  unit: string;
  unit_price: number;
  discount_pct: number;
  tax_rate: number;
  line_total: number;
}

export interface ApiSaleReceiptPayment {
  method: string;
  amount: number;
  tendered: number | null;
  change: number | null;
}

/** Printable receipt payload embedded in every sale detail. */
export interface ApiSaleReceipt {
  number: string;
  sold_at: string | null;
  store: { name: string | null; address: string | null };
  customer: { id: number; code: string; name: string } | null;
  items: ApiSaleReceiptItem[];
  subtotal: number;
  discount_total: number;
  tax_total: number;
  total: number;
  payments: ApiSaleReceiptPayment[];
  change_due: number;
}

export interface ApiSale {
  id: number;
  number: string;
  sold_at: string | null;
  status: string;
  customer: { id: number; code: string; name: string } | null;
  warehouse: { id: number; code: string; name: string; address: string | null } | null;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  total: number;
  note: string | null;
  items: ApiSaleItem[];
  payments: ApiSalePayment[];
  payment_total: number;
  change_due: number;
  receipt: ApiSaleReceipt;
  created_at: string | null;
  updated_at: string | null;
  /** True when this response replayed an idempotent checkout. */
  duplicate: boolean;
}

export interface ApiSaleListItem {
  id: number;
  number: string;
  sold_at: string | null;
  status: string;
  customer: { id: number; code: string; name: string } | null;
  warehouse: { code: string; name: string };
  subtotal: number;
  discount_total: number;
  tax_total: number;
  total: number;
  item_count: number;
}

export interface SaleListParams {
  q?: string;
  status?: "held" | "completed" | "refunded" | "cancelled";
  customer_id?: number;
  date_from?: string;
  date_to?: string;
  payment_method?: string;
  sort?: "sold_at" | "total" | "number";
  order?: "asc" | "desc";
  page?: number;
  per_page?: number;
}

export interface PaymentMethodInput {
  code: string;
  label?: string;
  description?: string | null;
  is_active?: boolean;
  sort_order?: number;
  requires_reference?: boolean;
}

type QueryValue = string | number | boolean | undefined | null;

function toQuery(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

async function apiFetch<T>(
  path: string,
  init?: RequestInit & { params?: object },
): Promise<T> {
  const { params, ...rest } = init ?? {};
  const url = `/api/my/${path}${params ? toQuery(params as Record<string, QueryValue>) : ""}`;
  const response = await fetch(url, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(rest.headers ?? {}),
    },
  });
  let raw: unknown = null;
  try {
    raw = await response.json();
  } catch {
    throw new Error(`Request failed: ${response.status}`);
  }
  // The generated web-action wrapper may nest the module result in "body".
  const data =
    raw && typeof raw === "object" && "body" in (raw as Record<string, unknown>)
      ? (raw as Record<string, unknown>).body
      : raw;
  if (
    !response.ok ||
    !data ||
    typeof data !== "object" ||
    (data as { success?: boolean }).success === false ||
    (data as { error?: string | null }).error
  ) {
    const message =
      (data as { error?: string } | null)?.error ??
      `Request failed: ${response.status}`;
    throw new Error(message);
  }
  return (data as { data: T }).data;
}

function post<T>(path: string, body: object): Promise<T> {
  return apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) });
}

function put<T>(path: string, body: object): Promise<T> {
  return apiFetch<T>(path, { method: "PUT", body: JSON.stringify(body) });
}

function del<T>(path: string, body: object): Promise<T> {
  return apiFetch<T>(path, { method: "DELETE", body: JSON.stringify(body) });
}

// ---------------------------------------------------------------------------
// Inventory & stock movements (v1/inventory, v1/stock-movements)
// ---------------------------------------------------------------------------

export interface ApiWarehouse {
  id: number;
  code: string;
  name: string;
  is_default?: boolean;
}

export interface ApiInventoryItem {
  warehouse_id: number;
  warehouse: { code: string; name: string };
  variant_id: number;
  sku: string;
  reorder_point: number;
  qty_on_hand: number;
  qty_reserved: number;
  available: number;
  is_low_stock: boolean;
  product_id: number;
  product_name: string;
  unit: { code: string; name: string } | null;
  updated_at: string;
}

export interface ApiInventoryTotals {
  variant_id: number;
  on_hand: number;
  reserved: number;
  available: number;
  warehouses: number;
}

export interface ApiInventorySummary {
  low_stock_count: number;
  out_of_stock_count: number;
}

export interface InventoryListParams {
  warehouse_id?: number;
  product_id?: number;
  variant_id?: number;
  q?: string;
  low_stock?: boolean;
  include_zero?: boolean;
  sort?: "product" | "sku" | "qty" | "available" | "warehouse" | "updated";
  order?: "asc" | "desc";
  page?: number;
  per_page?: number;
}

export interface InventoryPage extends Page<ApiInventoryItem> {
  summary: ApiInventorySummary;
  warehouses: ApiWarehouse[];
  totals?: ApiInventoryTotals;
}

export type InventoryOperation = "entry" | "exit" | "adjustment" | "transfer";

export interface InventoryOperationInput {
  operation: InventoryOperation;
  variant_id: number;
  warehouse_id: number;
  to_warehouse_id?: number;
  qty: number;
  movement_type?: string;
  reason?: string;
  note?: string;
  user_id?: number;
  doc_type?: string;
  doc_id?: number;
  document_number?: string;
}

export interface ApiMovementRef {
  id: number;
  created_at: string;
  warehouse_id: number;
  movement_type: string;
  qty: number;
}

export interface ApiInventoryOperationResult {
  operation: InventoryOperation;
  variant_id: number;
  product_name: string;
  sku: string;
  warehouse?: { id: number; code: string; name: string };
  qty: number;
  qty_before?: number;
  qty_after?: number;
  from?: {
    warehouse: { id: number; code: string; name: string };
    qty_before: number;
    qty_after: number;
  };
  to?: {
    warehouse: { id: number; code: string; name: string };
    qty_before: number;
    qty_after: number;
  };
  adjustment?: {
    id: number;
    number: string;
    reason: string;
    user: { id: number; full_name: string } | null;
    note: string | null;
    posted_at: string;
  };
  movements: ApiMovementRef[];
}

export interface ApiStockMovement {
  id: number;
  created_at: string;
  movement_type: string;
  qty: number;
  warehouse: { id: number; code: string; name: string };
  variant_id: number;
  sku: string;
  product_id: number;
  product_name: string;
  unit: { code: string; name: string } | null;
  doc_type: string | null;
  doc_id: number | null;
  document_number: string | null;
  unit_cost: number | null;
  user: { id: number; full_name: string } | null;
  note: string | null;
}

export interface MovementListParams {
  variant_id?: number;
  product_id?: number;
  warehouse_id?: number;
  movement_type?: string;
  doc_type?: string;
  date_from?: string;
  date_to?: string;
  q?: string;
  sort?: "created_at" | "qty";
  order?: "asc" | "desc";
  page?: number;
  per_page?: number;
}

export const api = {
  products: {
    list: (params?: ProductListParams) =>
      apiFetch<Page<ApiProduct>>("v1/products", { params }),
    get: (id: number) => apiFetch<ApiProductDetail>(`v1/products/${id}`),
    create: (data: ProductInput) => post<ApiProductDetail>("v1/products", data),
    update: (data: Partial<ProductInput> & { id: number; restore?: boolean }) =>
      put<ApiProductDetail>("v1/products", data),
    archive: (id: number) =>
      del<{ archived: boolean; id: number }>("v1/products", { id }),
  },
  categories: {
    list: () =>
      apiFetch<{ items: ApiCategory[]; total: number }>("v1/categories"),
  },
  brands: {
    list: (params?: { include_inactive?: boolean }) =>
      apiFetch<{ items: ApiBrand[]; total: number }>("v1/brands", { params }),
    create: (data: { name: string; country?: string; website?: string }) =>
      post<ApiBrand>("v1/brands", data),
    update: (data: {
      id: number;
      name?: string;
      country?: string | null;
      website?: string | null;
      is_active?: boolean;
    }) => put<{ id: number; updated: boolean }>("v1/brands", data),
    archive: (id: number) =>
      del<{ archived: boolean; id: number }>("v1/brands", { id }),
  },
  units: {
    list: () => apiFetch<{ items: ApiUnit[]; total: number }>("v1/units"),
  },
  barcodes: {
    lookup: (code: string) =>
      apiFetch<BarcodeLookupResult>("v1/barcodes", { params: { code } }),
    list: (params?: {
      q?: string;
      product_id?: number;
      include_disabled?: boolean;
      page?: number;
      per_page?: number;
    }) => apiFetch<Page<ApiBarcode>>("v1/barcodes", { params }),
    assign: (data: {
      variant_id: number;
      code: string;
      symbology?: string;
      is_primary?: boolean;
      label?: string;
    }) => post<ApiBarcode>("v1/barcodes", data),
    update: (data: {
      id: number;
      label?: string | null;
      status?: string;
      is_primary?: boolean;
    }) => put<{ id: number; updated: boolean }>("v1/barcodes", data),
    remove: (id: number) =>
      del<{ deleted: boolean; id: number }>("v1/barcodes", { id }),
  },
  discounts: {
    list: (params?: { include_inactive?: boolean }) =>
      apiFetch<{ items: ApiDiscountRule[]; total: number }>("v1/discounts", {
        params,
      }),
    create: (data: {
      name: string;
      kind: "percent" | "fixed";
      amount: number;
      description?: string;
      min_qty?: number;
      category_id?: number | null;
      brand_id?: number | null;
    }) => post<{ id: number; name: string }>("v1/discounts", data),
    update: (data: {
      id: number;
      name?: string;
      kind?: "percent" | "fixed";
      amount?: number;
      description?: string | null;
      min_qty?: number;
      category_id?: number | null;
      brand_id?: number | null;
      is_active?: boolean;
    }) => put<{ id: number; updated: boolean }>("v1/discounts", data),
    remove: (id: number) =>
      del<{ deleted: boolean; id: number }>("v1/discounts", { id }),
  },
  customers: {
    list: (params?: CustomerListParams) =>
      apiFetch<Page<ApiCustomer>>("v1/customers", { params }),
    get: (id: number) => apiFetch<ApiCustomerDetail>(`v1/customers/${id}`),
    create: (data: CustomerInput) =>
      post<{ id: number; code: string }>("v1/customers", data),
    update: (data: Partial<CustomerInput> & { id: number; restore?: boolean }) =>
      put<{ id: number; updated: boolean; restored?: boolean | null }>(
        "v1/customers",
        data,
      ),
    archive: (id: number) =>
      del<{ archived: boolean; id: number }>("v1/customers", { id }),
  },
  suppliers: {
    list: (params?: SupplierListParams) =>
      apiFetch<Page<ApiSupplier>>("v1/suppliers", { params }),
    get: (id: number) => apiFetch<ApiSupplierDetail>(`v1/suppliers/${id}`),
    create: (data: SupplierInput) =>
      post<{ id: number; code: string }>("v1/suppliers", data),
    update: (data: Partial<SupplierInput> & { id: number; restore?: boolean }) =>
      put<{ id: number; updated: boolean; restored?: boolean | null }>(
        "v1/suppliers",
        data,
      ),
    archive: (id: number) =>
      del<{ archived: boolean; id: number }>("v1/suppliers", { id }),
  },
  sales: {
    list: (params?: SaleListParams) =>
      apiFetch<Page<ApiSaleListItem>>("v1/sales", { params }),
    get: (id: number) => apiFetch<ApiSale>(`v1/sales/${id}`),
    create: (data: SaleInput) => post<ApiSale>("v1/sales", data),
    cancel: (id: number, reason?: string) =>
      put<ApiSale>("v1/sales", { id, action: "cancel", reason }),
  },
  paymentMethods: {
    list: () =>
      apiFetch<{ items: ApiPaymentMethod[]; total: number }>(
        "v1/payment-methods",
      ),
    update: (data: PaymentMethodInput) =>
      put<ApiPaymentMethod>("v1/payment-methods", data),
  },
  inventory: {
    list: (params?: InventoryListParams) =>
      apiFetch<InventoryPage>("v1/inventory", { params }),
    operate: (data: InventoryOperationInput) =>
      post<ApiInventoryOperationResult>("v1/inventory", data),
  },
  movements: {
    list: (params?: MovementListParams) =>
      apiFetch<Page<ApiStockMovement>>("v1/stock-movements", { params }),
  },
};