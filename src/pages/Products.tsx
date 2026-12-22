/**
 * Products — server-backed catalog browser.
 *
 * List, search, filter and paginate through the PostgreSQL catalog via
 * /api/my/v1/products. Supports table and card views, server-side search
 * (name / SKU / barcode / description), category and brand filters, stock
 * filter, sorting, barcode scanning (keyboard-wedge or typed) and product
 * creation. Mock catalog data is no longer used here.
 */

import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Plus,
  ScanBarcode,
} from "lucide-react";
import { toast } from "sonner";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { ProductCard } from "@/components/shared/ProductCard";
import { ProductFormDialog } from "@/components/shared/ProductFormDialog";
import { ProductImage } from "@/components/shared/ProductImage";
import { StockBadge } from "@/components/shared/StatusBadge";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { useBrands, useCategories, useProducts } from "@/hooks/useCatalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { ApiProduct } from "@/lib/api";
import { api } from "@/lib/api";
import { formatCurrency, formatNumber } from "@/lib/format";

const BARCODE_RE = /^\d{8,14}$/;
const PAGE_SIZES = [12, 24, 48];

function useDebounced(value: string, delay = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export default function Products() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [view, setView] = useState<"table" | "grid">("table");
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const debouncedQuery = useDebounced(query);
  const [category, setCategory] = useState(searchParams.get("category") ?? "all");
  const [brand, setBrand] = useState(searchParams.get("brand") ?? "all");
  const [stockFilter, setStockFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(24);
  const [createOpen, setCreateOpen] = useState(false);
  const [scanCode, setScanCode] = useState("");

  const categories = useCategories();
  const brands = useBrands();

  // Keep URL params in sync so links like /products?category=hand-tools work.
  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery) next.set("q", debouncedQuery);
    if (category !== "all") next.set("category", category);
    if (brand !== "all") next.set("brand", brand);
    setSearchParams(next, { replace: true });
  }, [debouncedQuery, category, brand, setSearchParams]);

  // Reset to page 1 whenever the query shape changes.
  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, category, brand, stockFilter, sort, perPage]);

  const listParams = useMemo(
    () => ({
      q: debouncedQuery || undefined,
      category: category !== "all" ? category : undefined,
      brand: brand !== "all" ? brand : undefined,
      in_stock: stockFilter === "in-stock" ? true : undefined,
      sort: sort as "name" | "price" | "stock" | "created",
      order: "asc" as const,
      page,
      per_page: perPage,
    }),
    [debouncedQuery, category, brand, stockFilter, sort, page, perPage],
  );

  const listQuery = useProducts(listParams);

  /** Resolve a scanned/typed barcode and open the product. */
  const openBarcode = async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    try {
      const result = await api.barcodes.lookup(trimmed);
      navigate(`/products/${result.product_id}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : `No product for code ${trimmed}`,
      );
    }
  };

  // Keyboard-wedge scanner support: a fast burst + Enter opens the product.
  useBarcodeScanner((code) => void openBarcode(code));

  const handleScanSubmit = () => {
    void openBarcode(scanCode);
    setScanCode("");
  };

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = listQuery.data?.total_pages ?? 1;

  const columns: Column<ApiProduct>[] = [
    {
      key: "name",
      header: "Product",
      render: (p) => (
        <div className="flex min-w-0 items-center gap-3">
          <ProductImage
            src={p.image_url}
            alt={p.name}
            className="h-10 w-10 shrink-0 rounded-md"
            iconClassName="h-4 w-4"
          />
          <div className="min-w-0">
            <p className="truncate font-medium">{p.name}</p>
            <p className="font-mono text-xs text-muted-foreground">
              {p.variant?.sku ?? "—"}
              {p.variant?.is_package ? ` · pack ×${p.variant.pack_qty}` : ""}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "category",
      header: "Category",
      render: (p) => (
        <span className="text-muted-foreground">{p.category.name}</span>
      ),
    },
    {
      key: "brand",
      header: "Brand",
      render: (p) =>
        p.brand?.name ?? (
          <span className="text-muted-foreground/60">—</span>
        ),
    },
    {
      key: "barcode",
      header: "Barcode",
      render: (p) => (
        <span className="font-mono text-xs">{p.barcode ?? "—"}</span>
      ),
    },
    {
      key: "price",
      header: "Price",
      render: (p) => (
        <span className="font-semibold tabular-nums">
          {formatCurrency(p.variant?.retail_price ?? 0)}
        </span>
      ),
    },
    {
      key: "stock",
      header: "Stock",
      render: (p) => (
        <div className="flex items-center gap-2">
          <span className="tabular-nums">{formatNumber(p.available)}</span>
          <StockBadge
            stock={p.available}
            reorderLevel={p.variant?.reorder_point ?? 0}
          />
        </div>
      ),
    },
    {
      key: "location",
      header: "Location",
      render: (p) => (
        <span className="font-mono text-xs">
          {p.variant?.shelf_location ?? "—"}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Products"
        description={
          listQuery.isPending
            ? "Loading catalog…"
            : `${formatNumber(total)} products in the catalog`
        }
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus /> New product
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:max-w-xs">
          <ScanBarcode
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="products-search"
            name="q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, SKU or barcode…"
            aria-label="Search products"
            className="pl-9"
          />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="w-44" aria-label="Filter by category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories.data?.items.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={brand} onValueChange={setBrand}>
          <SelectTrigger className="w-40" aria-label="Filter by brand">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All brands</SelectItem>
            {brands.data?.items.map((b) => (
              <SelectItem key={b.id} value={String(b.id)}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={stockFilter} onValueChange={setStockFilter}>
          <SelectTrigger className="w-36" aria-label="Filter by stock">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any stock</SelectItem>
            <SelectItem value="in-stock">In stock</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={setSort}>
          <SelectTrigger className="w-40" aria-label="Sort products">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">Sort: Name</SelectItem>
            <SelectItem value="price">Sort: Price</SelectItem>
            <SelectItem value="stock">Sort: Stock</SelectItem>
            <SelectItem value="created">Sort: Newest</SelectItem>
          </SelectContent>
        </Select>

        <div className="ml-auto flex items-center gap-2">
          <div className="relative w-44">
            <Input
              id="products-scan"
              name="scan"
              value={scanCode}
              onChange={(e) => setScanCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleScanSubmit();
                }
              }}
              placeholder="Scan / type code…"
              aria-label="Scan or type a barcode to open the product"
              className="h-9 pr-9 font-mono text-xs"
            />
            <ScanBarcode
              className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
          <div className="flex rounded-md border p-0.5" role="group" aria-label="View mode">
            <Button
              variant={view === "table" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setView("table")}
              aria-pressed={view === "table"}
            >
              <List /> Table
            </Button>
            <Button
              variant={view === "grid" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setView("grid")}
              aria-pressed={view === "grid"}
            >
              <LayoutGrid /> Cards
            </Button>
          </div>
        </div>
      </div>

      {listQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="font-medium text-destructive">Failed to load products</p>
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
      ) : listQuery.isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : view === "table" ? (
        <>
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(p) => String(p.id)}
            pageSize={items.length || 1}
            emptyTitle="No products found"
            emptyDescription="Try a different search term or clear the filters."
            onRowClick={(p) => navigate(`/products/${p.id}`)}
          />
          <PaginationFooter
            page={page}
            totalPages={totalPages}
            total={total}
            perPage={perPage}
            perPageOptions={PAGE_SIZES}
            onPageChange={setPage}
            onPerPageChange={setPerPage}
          />
        </>
      ) : (
        <>
          {items.length === 0 ? (
            <p className="py-16 text-center text-muted-foreground">
              No products match the current filters.
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {items.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  onClick={(product) => navigate(`/products/${product.id}`)}
                />
              ))}
            </div>
          )}
          <PaginationFooter
            page={page}
            totalPages={totalPages}
            total={total}
            perPage={perPage}
            perPageOptions={PAGE_SIZES}
            onPageChange={setPage}
            onPerPageChange={setPerPage}
          />
        </>
      )}

      <ProductFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSaved={(detail) => navigate(`/products/${detail.id}`)}
      />
    </div>
  );
}

function PaginationFooter({
  page,
  totalPages,
  total,
  perPage,
  perPageOptions,
  onPageChange,
  onPerPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  perPage: number;
  perPageOptions: number[];
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
}) {
  if (total === 0) return null;
  const from = (page - 1) * perPage + 1;
  const to = Math.min(page * perPage, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <p>
        Showing {formatNumber(from)}–{formatNumber(to)} of{" "}
        {formatNumber(total)} products
      </p>
      <div className="flex items-center gap-2">
        <Select
          value={String(perPage)}
          onValueChange={(value) => onPerPageChange(Number(value))}
        >
          <SelectTrigger className="h-8 w-[7.5rem]" aria-label="Rows per page">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {perPageOptions.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size} / page
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="px-2 font-medium text-foreground">
            {page} / {totalPages}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}