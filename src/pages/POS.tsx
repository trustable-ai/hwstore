/**
 * Point of Sale — API-driven counter sales screen.
 *
 * Product grid, search and category chips come from /api/my/v1/products and
 * /api/my/v1/categories (the 16 photographed tool images render in the grid
 * via each product's `image_url`). Barcode scanning is supported two ways:
 *   1. a keyboard-wedge scanner anywhere on the page (fast burst + Enter
 *      adds the product to the cart),
 *   2. typing/scanning into the search field and pressing Enter, which
 *      resolves through /api/my/v1/barcodes?code= first.
 *
 * Checkout is fully server-side: the cart preview mirrors the backend's
 * Decimal math (discount first, VAT on top, cents rounding), then POST
 * /api/my/v1/sales creates the sale in one transaction with stock moves and
 * payments. An idempotency key makes retried checkouts safe. After the sale
 * the receipt preview (built from the server's receipt payload) can be
 * printed.
 *
 * Keyboard: "/" focuses the search field, Enter adds a barcode or the single
 * matching product, Escape clears the search.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Barcode,
  Minus,
  Package,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { ProductImage } from "@/components/shared/ProductImage";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PaymentDialog } from "@/components/pos/PaymentDialog";
import { ReceiptDialog } from "@/components/pos/ReceiptDialog";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { useCategories, useProducts } from "@/hooks/useCatalog";
import { useCustomerOptions } from "@/hooks/usePartners";
import { useCreateSale, usePaymentMethods } from "@/hooks/useSales";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  api,
  type ApiProduct,
  type ApiSale,
  type SalePaymentInput,
} from "@/lib/api";
import { formatCurrency, roundCents, saleLineMath } from "@/lib/format";
import { cn } from "@/lib/utils";

const BARCODE_RE = /^\d{8,14}$/;

interface CartLine {
  key: string;
  productId: number;
  variantId: number;
  name: string;
  sku: string;
  qty: number;
  unitPrice: number;
  discount: number;
  taxRate: number;
  isPackage: boolean;
  packQty: number;
  maxQty: number;
}

function useDebounced(value: string, delay = 250): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** Unique key per checkout session so retries never double-charge. */
function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `pos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const chipClass = (active: boolean) =>
  cn(
    "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "border-primary bg-primary text-primary-foreground shadow-sm"
      : "bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground",
  );

export default function POS() {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounced(query);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string>("walk-in");

  // Checkout / receipt state.
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutKey, setCheckoutKey] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastSale, setLastSale] = useState<ApiSale | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);

  const categories = useCategories();
  const customerOptions = useCustomerOptions();
  const paymentMethods = usePaymentMethods();
  const createSale = useCreateSale();
  const listQuery = useProducts({
    q: debouncedQuery || undefined,
    category: categoryFilter !== "all" ? categoryFilter : undefined,
    per_page: 48,
    sort: "name",
  });

  const products = listQuery.data?.items ?? [];

  const activeMethods = useMemo(
    () =>
      (paymentMethods.data?.items ?? [])
        .filter((m) => m.is_active)
        .sort((a, b) => a.sort_order - b.sort_order),
    [paymentMethods.data],
  );

  const methodLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of paymentMethods.data?.items ?? []) map[m.code] = m.label;
    return map;
  }, [paymentMethods.data]);

  const addToCart = (product: ApiProduct) => {
    const variant = product.variant;
    if (!variant) {
      toast.error(`${product.name} has no sellable variant`);
      return;
    }
    const available = product.available ?? 0;
    if (available <= 0) {
      toast.error(`${product.name} is out of stock`);
      return;
    }
    const key = String(variant.id);
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) {
        if (existing.qty >= available) {
          toast.warning(`Only ${available} in stock`);
          return prev;
        }
        return prev.map((l) =>
          l.key === key ? { ...l, qty: l.qty + 1, maxQty: available } : l,
        );
      }
      return [
        ...prev,
        {
          key,
          productId: product.id,
          variantId: variant.id,
          name: product.name,
          sku: variant.sku,
          qty: 1,
          unitPrice: variant.retail_price,
          discount: 0,
          taxRate: product.tax_rate ?? 22,
          isPackage: variant.is_package,
          packQty: variant.pack_qty ?? 1,
          maxQty: available,
        },
      ];
    });
  };

  /** Resolve a scanned/typed barcode and add the product to the cart. */
  const scanAdd = async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    try {
      const result = await api.barcodes.lookup(trimmed);
      const page = await api.products.list({
        barcode: trimmed,
        per_page: 1,
      });
      const product = page.items[0];
      if (!product) {
        toast.error(`No sellable product for code ${trimmed}`);
        return;
      }
      addToCart(product);
      toast.success(`Added ${result.product_name}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : `No product for code ${trimmed}`,
      );
    }
  };

  // Keyboard-wedge scanner: works anywhere on the page, even without focus.
  useBarcodeScanner((code) => void scanAdd(code));

  // "/" focuses the search field from anywhere (counter fast path).
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const handleSearchEnter = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    if (BARCODE_RE.test(trimmed)) {
      void scanAdd(trimmed);
      setQuery("");
      return;
    }
    // Fast path: an unambiguous single match is added directly.
    if (products.length === 1) {
      addToCart(products[0]);
      setQuery("");
    } else if (products.length > 1) {
      toast.info(`${products.length} matches — click a product to add it`);
    }
  };

  const changeQty = (key: string, delta: number) => {
    const line = cart.find((l) => l.key === key);
    if (!line) return;
    const next = line.qty + delta;
    if (delta > 0 && next > line.maxQty) {
      toast.warning(`Only ${line.maxQty} in stock`);
      return;
    }
    setCart((prev) =>
      prev
        .map((l) => (l.key === key ? { ...l, qty: Math.max(0, next) } : l))
        .filter((l) => l.qty > 0),
    );
  };

  const setQty = (key: string, value: number) => {
    const line = cart.find((l) => l.key === key);
    if (!line) return;
    let qty = Number.isFinite(value) ? value : 0;
    if (qty > line.maxQty) {
      qty = line.maxQty;
      toast.warning(`Only ${line.maxQty} in stock`);
    }
    setCart((prev) =>
      prev
        .map((l) => (l.key === key ? { ...l, qty } : l))
        .filter((l) => l.qty > 0),
    );
  };

  const setDiscount = (key: string, value: number) => {
    const clamped = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
    setCart((prev) =>
      prev.map((l) => (l.key === key ? { ...l, discount: clamped } : l)),
    );
  };

  const removeLine = (key: string) =>
    setCart((prev) => prev.filter((l) => l.key !== key));

  // Totals mirror the backend exactly: per-line discount, then VAT on top,
  // each step rounded to cents (ROUND_HALF_EVEN like Python's Decimal).
  const totals = useMemo(() => {
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    for (const line of cart) {
      const math = saleLineMath(line.qty, line.unitPrice, line.discount, line.taxRate);
      subtotal += math.lineSub;
      discount += math.discountAmount;
      tax += math.lineTax;
    }
    return {
      subtotal: roundCents(subtotal),
      discount: roundCents(discount),
      tax: roundCents(tax),
      total: roundCents(subtotal + tax),
    };
  }, [cart]);

  const itemCount = cart.reduce((sum, l) => sum + l.qty, 0);
  const selectedCustomer = customerOptions.data?.items.find(
    (c) => String(c.id) === customerId,
  );

  const openCheckout = () => {
    setCheckoutKey(makeIdempotencyKey());
    setSubmitError(null);
    setCheckoutOpen(true);
  };

  /** Server-authoritative checkout; the dialog stays open on failure so the
   *  same idempotency key can be retried safely. */
  const confirmSale = (payments: SalePaymentInput[]) => {
    setSubmitError(null);
    createSale.mutate(
      {
        items: cart.map((line) => ({
          variant_id: line.variantId,
          qty: line.qty,
          unit_price: line.unitPrice,
          discount_pct: line.discount,
          tax_rate: line.taxRate,
        })),
        payments,
        customer_id: customerId === "walk-in" ? undefined : Number(customerId),
        idempotency_key: checkoutKey,
      },
      {
        onSuccess: (sale) => {
          if (sale.duplicate) {
            toast.warning("Duplicate checkout detected — showing the original sale");
          } else {
            toast.success(`Sale ${sale.number} completed`);
          }
          setLastSale(sale);
          setCheckoutOpen(false);
          setReceiptOpen(true);
          setCart([]);
          setCustomerId("walk-in");
        },
        onError: (error) => {
          setSubmitError(
            error instanceof Error ? error.message : "Checkout failed. Try again.",
          );
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100vh-7rem)] lg:flex-row">
      {/* Product lookup */}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="relative">
          <Search
            className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="pos-search"
            name="pos-search"
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSearchEnter();
              } else if (e.key === "Escape") {
                setQuery("");
              }
            }}
            placeholder="Scan barcode or search by name / SKU…"
            className="h-12 pl-10 pr-10 text-base"
            autoFocus
            autoComplete="off"
            aria-label="Search products or enter a barcode"
          />
          <Barcode
            className="absolute right-3 top-1/2 h-5 w-5 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
        <p className="text-[11px] text-muted-foreground">
          USB scanners work as keyboards — just scan. Press{" "}
          <kbd className="rounded border bg-muted px-1 font-mono text-[10px]">/</kbd>{" "}
          to focus search, Enter adds a barcode or a single match.
        </p>

        {/* Category chips — one tap to switch the whole grid */}
        <div
          className="scrollbar-thin -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
          role="group"
          aria-label="Product categories"
        >
          {categories.isPending
            ? Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-7 w-24 shrink-0 rounded-full" />
              ))
            : (
                <>
                  <button
                    type="button"
                    className={chipClass(categoryFilter === "all")}
                    aria-pressed={categoryFilter === "all"}
                    onClick={() => setCategoryFilter("all")}
                  >
                    All products
                  </button>
                  {categories.data?.items.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={chipClass(categoryFilter === String(c.id))}
                      aria-pressed={categoryFilter === String(c.id)}
                      onClick={() => setCategoryFilter(String(c.id))}
                    >
                      {c.name}
                    </button>
                  ))}
                </>
              )}
        </div>

        <div className="scrollbar-thin grid flex-1 grid-cols-2 content-start gap-3 overflow-y-auto pb-2 sm:grid-cols-3 xl:grid-cols-4">
          {listQuery.isPending
            ? Array.from({ length: 12 }).map((_, index) => (
                <Skeleton key={index} className="h-48 w-full" />
              ))
            : listQuery.isError
              ? (
                  <div className="col-span-full py-16 text-center">
                    <p className="font-medium text-destructive">
                      Failed to load products
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {listQuery.error instanceof Error
                        ? listQuery.error.message
                        : "Unexpected error."}
                    </p>
                    <Button
                      variant="outline"
                      className="mt-4"
                      onClick={() => listQuery.refetch()}
                    >
                      Retry
                    </Button>
                  </div>
                )
              : products.map((p) => {
                  const out = (p.available ?? 0) <= 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addToCart(p)}
                      disabled={out}
                      className={cn(
                        "group flex flex-col rounded-lg border bg-card p-3 text-left shadow-sm transition-all",
                        out
                          ? "cursor-not-allowed opacity-50"
                          : "hover:border-primary hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]",
                      )}
                    >
                      <div className="relative">
                        <ProductImage
                          src={p.image_url}
                          alt={p.name}
                          className="mb-2 h-20 w-full rounded-md"
                          iconClassName="h-7 w-7"
                        />
                        {p.variant?.is_package && (
                          <Badge
                            variant="info"
                            className="absolute right-1.5 top-1.5 gap-1"
                          >
                            <Package className="h-3 w-3" aria-hidden="true" />
                            ×{p.variant.pack_qty}
                          </Badge>
                        )}
                      </div>
                      <p className="line-clamp-2 min-h-[2.5rem] text-sm font-medium leading-snug">
                        {p.name}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                        {p.variant?.sku ?? "—"}
                      </p>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-sm font-bold">
                          {formatCurrency(p.variant?.retail_price ?? 0)}
                        </span>
                        {out ? (
                          <Badge variant="destructive">Out</Badge>
                        ) : (p.available ?? 0) <=
                            (p.variant?.reorder_point ?? 0) ? (
                          <Badge variant="warning">{p.available} left</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {p.available} in stock
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
          {!listQuery.isPending &&
            !listQuery.isError &&
            products.length === 0 && (
              <div className="col-span-full py-16 text-center">
                <Search
                  className="mx-auto h-10 w-10 text-muted-foreground/40"
                  aria-hidden="true"
                />
                <p className="mt-3 font-medium">
                  No products match “{query}”
                </p>
                <p className="text-sm text-muted-foreground">
                  Check the barcode or try a different search term.
                </p>
              </div>
            )}
        </div>
      </div>

      {/* Cart */}
      <Card className="flex w-full flex-col lg:w-96">
        <div className="flex items-center justify-between border-b p-4">
          <div className="flex items-center gap-2">
            <ShoppingCart
              className="h-5 w-5 text-primary"
              aria-hidden="true"
            />
            <h2 className="font-semibold">Current sale</h2>
            {itemCount > 0 && <Badge variant="secondary">{itemCount} items</Badge>}
          </div>
          {cart.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setClearOpen(true)}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 /> Clear
            </Button>
          )}
        </div>

        <div className="border-b p-4">
          <Label
            htmlFor="pos-customer"
            className="text-xs text-muted-foreground"
          >
            Customer
          </Label>
          <Select value={customerId} onValueChange={setCustomerId}>
            <SelectTrigger id="pos-customer" name="pos-customer" className="mt-1.5">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="walk-in">Walk-in customer</SelectItem>
              {customerOptions.data?.items.map((c) => (
                <SelectItem key={c.id} value={String(c.id)}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {customerOptions.isError && (
            <p className="mt-1.5 text-xs text-destructive">
              Could not load customers —{" "}
              <button
                type="button"
                className="underline"
                onClick={() => customerOptions.refetch()}
              >
                retry
              </button>
            </p>
          )}
          {selectedCustomer && (
            <div className="mt-2 flex items-center justify-between rounded-md bg-muted/50 p-2 text-xs">
              <span className="text-muted-foreground">
                Balance{" "}
                <span
                  className={
                    selectedCustomer.balance > 0
                      ? "font-semibold text-warning"
                      : "font-semibold"
                  }
                >
                  {formatCurrency(selectedCustomer.balance)}
                </span>
              </span>
              <span className="text-muted-foreground">
                Credit available{" "}
                <span className="font-semibold">
                  {formatCurrency(
                    selectedCustomer.credit_limit - selectedCustomer.balance,
                  )}
                </span>
              </span>
            </div>
          )}
        </div>

        <div className="scrollbar-thin min-h-[120px] flex-1 overflow-y-auto">
          {cart.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-10 text-center">
              <ShoppingCart
                className="h-10 w-10 text-muted-foreground/40"
                aria-hidden="true"
              />
              <p className="mt-3 text-sm font-medium">Cart is empty</p>
              <p className="px-6 text-xs text-muted-foreground">
                Scan a barcode or tap a product to add it to the sale. USB
                scanners work as keyboards — just scan.
              </p>
            </div>
          ) : (
            <ul className="divide-y">
              {cart.map((line) => {
                const math = saleLineMath(
                  line.qty,
                  line.unitPrice,
                  line.discount,
                  line.taxRate,
                );
                return (
                  <li key={line.key} className="p-3">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{line.name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {line.sku} · {formatCurrency(line.unitPrice)} · VAT{" "}
                          {line.taxRate}%
                          {line.isPackage ? ` · pack ×${line.packQty}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => changeQty(line.key, -1)}
                          aria-label={`Decrease quantity of ${line.name}`}
                        >
                          <Minus className="h-3 w-3" />
                        </Button>
                        <Input
                          type="number"
                          min={1}
                          value={line.qty}
                          onChange={(e) => setQty(line.key, Number(e.target.value))}
                          className="h-7 w-12 rounded-md border bg-background px-1 text-center text-sm"
                          aria-label={`Quantity of ${line.name}`}
                          id={`pos-qty-${line.key}`}
                          name={`pos-qty-${line.key}`}
                        />
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => changeQty(line.key, 1)}
                          aria-label={`Increase quantity of ${line.name}`}
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                      </div>
                      <span className="w-20 text-right text-sm font-semibold tabular-nums">
                        {formatCurrency(math.lineTotal)}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        onClick={() => removeLine(line.key)}
                        aria-label={`Remove ${line.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <Label
                        htmlFor={`pos-discount-${line.key}`}
                        className="text-[11px] text-muted-foreground"
                      >
                        Discount
                      </Label>
                      <Input
                        id={`pos-discount-${line.key}`}
                        name={`pos-discount-${line.key}`}
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={line.discount}
                        onChange={(e) => setDiscount(line.key, Number(e.target.value))}
                        className="h-6 w-16 rounded-md border bg-background px-1.5 text-xs tabular-nums"
                        aria-label={`Discount percent for ${line.name}`}
                      />
                      <span className="text-[11px] text-muted-foreground">
                        % off
                        {line.discount > 0 && math.discountAmount > 0 && (
                          <span className="text-success">
                            {" "}
                            · −{formatCurrency(math.discountAmount)}
                          </span>
                        )}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-3 border-t p-4">
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatCurrency(totals.subtotal)}</span>
            </div>
            {totals.discount > 0 && (
              <div className="flex justify-between text-success">
                <span>Discount</span>
                <span className="tabular-nums">
                  −{formatCurrency(totals.discount)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-muted-foreground">
              <span>VAT</span>
              <span className="tabular-nums">{formatCurrency(totals.tax)}</span>
            </div>
            <div className="flex justify-between border-t pt-1.5 text-base font-bold">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(totals.total)}</span>
            </div>
          </div>
          <Button
            className="w-full"
            size="lg"
            disabled={cart.length === 0}
            onClick={openCheckout}
          >
            Charge {formatCurrency(totals.total)}
          </Button>
        </div>
      </Card>

      {/* Checkout with split payments */}
      <PaymentDialog
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        total={totals.total}
        itemCount={itemCount}
        customerName={selectedCustomer?.name ?? null}
        methods={activeMethods}
        methodsLoading={paymentMethods.isPending}
        methodsError={paymentMethods.isError}
        onRetryMethods={() => paymentMethods.refetch()}
        submitting={createSale.isPending}
        submitError={submitError}
        onConfirm={confirmSale}
      />

      {/* Printable receipt preview */}
      <ReceiptDialog
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        sale={lastSale}
        methodLabels={methodLabels}
      />

      <ConfirmDialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        title="Clear current sale?"
        description="This removes every line from the cart. Nothing is submitted to the backend."
        confirmLabel="Clear cart"
        destructive
        onConfirm={() => {
          setCart([]);
          setClearOpen(false);
        }}
      />
    </div>
  );
}