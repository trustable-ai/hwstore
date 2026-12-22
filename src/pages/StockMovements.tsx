/**
 * Stock Movements — the append-only movement history from
 * /api/my/v1/stock-movements.
 *
 * Every stock change (purchase, sale, sale return, adjustment, transfer,
 * damage, count) is recorded once and can never be edited or deleted. This
 * page is the audit trail: server-driven search, movement-type / document-type
 * / warehouse / date-range filters, sorting and pagination. It can be opened
 * pre-filtered to a product (`?product_id=`) or variant (`?variant_id=`) from
 * the product detail page or the inventory table.
 */

import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowDownRight,
  ArrowUpRight,
  ClipboardEdit,
  Search,
  X,
} from "lucide-react";

import { StockOperationDialog } from "@/components/inventory/StockOperationDialog";
import {
  DOC_TYPES,
  DOC_TYPE_LABELS,
  MOVEMENT_TYPES,
  MOVEMENT_TYPE_LABELS,
  MOVEMENT_TYPE_VARIANT,
} from "@/components/inventory/movementMeta";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { PaginationFooter } from "@/components/shared/PaginationFooter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { useInventoryLevels, useStockMovements } from "@/hooks/useInventory";
import type { ApiStockMovement, MovementListParams } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const PAGE_SIZES = [10, 25, 50];

function useDebounced(value: string, delay = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export default function StockMovements() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const debouncedQuery = useDebounced(query);
  const [movementType, setMovementType] = useState(
    searchParams.get("type") ?? "all",
  );
  const [docType, setDocType] = useState(searchParams.get("doc") ?? "all");
  const [warehouse, setWarehouse] = useState(searchParams.get("wh") ?? "all");
  const [dateFrom, setDateFrom] = useState(searchParams.get("from") ?? "");
  const [dateTo, setDateTo] = useState(searchParams.get("to") ?? "");
  const [productId, setProductId] = useState(searchParams.get("product_id") ?? "");
  const [variantId, setVariantId] = useState(
    searchParams.get("variant_id") ?? "",
  );
  const [sort, setSort] = useState<NonNullable<MovementListParams["sort"]>>(
    "created_at",
  );
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [dialogOpen, setDialogOpen] = useState(false);

  // Warehouse registry comes from the inventory endpoint (lightweight call).
  const warehousesQuery = useInventoryLevels({ per_page: 1 });
  const warehouses = warehousesQuery.data?.warehouses ?? [];

  // Keep URL params in sync so filtered views are shareable/bookmarkable.
  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery) next.set("q", debouncedQuery);
    if (movementType !== "all") next.set("type", movementType);
    if (docType !== "all") next.set("doc", docType);
    if (warehouse !== "all") next.set("wh", warehouse);
    if (dateFrom) next.set("from", dateFrom);
    if (dateTo) next.set("to", dateTo);
    if (productId) next.set("product_id", productId);
    if (variantId) next.set("variant_id", variantId);
    setSearchParams(next, { replace: true });
  }, [
    debouncedQuery,
    movementType,
    docType,
    warehouse,
    dateFrom,
    dateTo,
    productId,
    variantId,
    setSearchParams,
  ]);

  // Reset to page 1 whenever the query shape changes.
  useEffect(() => {
    setPage(1);
  }, [
    debouncedQuery,
    movementType,
    docType,
    warehouse,
    dateFrom,
    dateTo,
    productId,
    variantId,
    sort,
    order,
    perPage,
  ]);

  const listParams = useMemo<MovementListParams>(
    () => ({
      q: debouncedQuery || undefined,
      movement_type: movementType !== "all" ? movementType : undefined,
      doc_type: docType !== "all" ? docType : undefined,
      warehouse_id: warehouse !== "all" ? Number(warehouse) : undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      product_id: productId ? Number(productId) : undefined,
      variant_id: variantId ? Number(variantId) : undefined,
      sort,
      order,
      page,
      per_page: perPage,
    }),
    [
      debouncedQuery,
      movementType,
      docType,
      warehouse,
      dateFrom,
      dateTo,
      productId,
      variantId,
      sort,
      order,
      page,
      perPage,
    ],
  );

  const listQuery = useStockMovements(listParams);
  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = listQuery.data?.total_pages ?? 1;

  const hasContextFilter = !!productId || !!variantId;
  const contextLabel = productId
    ? items[0]?.product_name
      ? `Product: ${items[0].product_name}`
      : `Product #${productId}`
    : `Variant #${variantId}`;

  function clearContext() {
    setProductId("");
    setVariantId("");
  }

  function clearFilters() {
    setQuery("");
    setMovementType("all");
    setDocType("all");
    setWarehouse("all");
    setDateFrom("");
    setDateTo("");
    clearContext();
  }

  const filtersActive =
    !!debouncedQuery ||
    movementType !== "all" ||
    docType !== "all" ||
    warehouse !== "all" ||
    !!dateFrom ||
    !!dateTo ||
    hasContextFilter;

  const columns: Column<ApiStockMovement>[] = [
    {
      key: "date",
      header: "Date",
      render: (m) => (
        <span className="text-sm text-muted-foreground">
          {formatDateTime(m.created_at)}
        </span>
      ),
    },
    {
      key: "product",
      header: "Product",
      render: (m) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{m.product_name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {m.sku}
          </p>
        </div>
      ),
    },
    {
      key: "warehouse",
      header: "Warehouse",
      render: (m) => (
        <span className="text-sm text-muted-foreground">
          {m.warehouse.name}
        </span>
      ),
    },
    {
      key: "type",
      header: "Type",
      render: (m) => (
        <Badge
          variant={MOVEMENT_TYPE_VARIANT[m.movement_type] ?? "muted"}
          className="capitalize"
        >
          {MOVEMENT_TYPE_LABELS[m.movement_type] ?? m.movement_type}
        </Badge>
      ),
    },
    {
      key: "qty",
      header: "Qty",
      render: (m) => (
        <span
          className={cn(
            "inline-flex items-center gap-1 font-semibold tabular-nums",
            m.qty >= 0 ? "text-success" : "text-destructive",
          )}
        >
          {m.qty >= 0 ? (
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {m.qty > 0 ? "+" : ""}
          {formatNumber(m.qty)}
        </span>
      ),
    },
    {
      key: "reference",
      header: "Reference",
      render: (m) =>
        m.document_number ? (
          <span className="font-mono text-xs text-muted-foreground">
            {m.document_number}
          </span>
        ) : m.doc_type ? (
          <span className="text-xs text-muted-foreground">
            {DOC_TYPE_LABELS[m.doc_type] ?? m.doc_type}
          </span>
        ) : (
          <span className="text-muted-foreground/50">—</span>
        ),
    },
    {
      key: "user",
      header: "User",
      render: (m) => (
        <span className="text-sm text-muted-foreground">
          {m.user?.full_name ?? "—"}
        </span>
      ),
    },
    {
      key: "note",
      header: "Note",
      render: (m) =>
        m.note ? (
          <span
            className="line-clamp-1 max-w-[220px] text-sm text-muted-foreground"
            title={m.note}
          >
            {m.note}
          </span>
        ) : (
          <span className="text-muted-foreground/50">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stock Movements"
        description={
          listQuery.isPending
            ? "Loading movement history…"
            : `${formatNumber(total)} recorded movements — append-only audit trail`
        }
        actions={
          <Button variant="outline" onClick={() => setDialogOpen(true)}>
            <ClipboardEdit /> Stock operation
          </Button>
        }
      />

      {/* Product / variant context filter chip. */}
      {hasContextFilter && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">Filtered to</span>
          <Badge variant="info">{contextLabel}</Badge>
          <button
            type="button"
            onClick={clearContext}
            className="ml-auto inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
            aria-label="Clear product filter"
          >
            <X className="h-4 w-4" aria-hidden="true" /> Clear
          </button>
        </div>
      )}

      {/* Filters. */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="movements-search"
            name="q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search product, SKU, reference, note…"
            aria-label="Search movements"
            className="pl-9"
          />
        </div>
        <Select value={movementType} onValueChange={setMovementType}>
          <SelectTrigger className="w-40" aria-label="Filter by movement type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {MOVEMENT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {MOVEMENT_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={docType} onValueChange={setDocType}>
          <SelectTrigger className="w-40" aria-label="Filter by document type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All documents</SelectItem>
            {DOC_TYPES.map((d) => (
              <SelectItem key={d} value={d}>
                {DOC_TYPE_LABELS[d]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={warehouse} onValueChange={setWarehouse}>
          <SelectTrigger className="w-40" aria-label="Filter by warehouse">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All warehouses</SelectItem>
            {warehouses.map((w) => (
              <SelectItem key={w.id} value={String(w.id)}>
                {w.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1.5">
          <Label
            htmlFor="movements-date-from"
            className="text-xs text-muted-foreground"
          >
            From
          </Label>
          <Input
            id="movements-date-from"
            name="date_from"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-36"
          />
          <Label
            htmlFor="movements-date-to"
            className="text-xs text-muted-foreground"
          >
            To
          </Label>
          <Input
            id="movements-date-to"
            name="date_to"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-36"
          />
        </div>
        <Select
          value={sort}
          onValueChange={(value) =>
            setSort(value as NonNullable<MovementListParams["sort"]>)
          }
        >
          <SelectTrigger className="w-36" aria-label="Sort movements">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="created_at">Sort: Date</SelectItem>
            <SelectItem value="qty">Sort: Quantity</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => setOrder(order === "asc" ? "desc" : "asc")}
          aria-label={order === "asc" ? "Sort ascending" : "Sort descending"}
          title={order === "asc" ? "Oldest first" : "Newest first"}
        >
          {order === "asc" ? (
            <span className="text-sm font-semibold">↑</span>
          ) : (
            <span className="text-sm font-semibold">↓</span>
          )}
        </Button>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <X className="h-4 w-4" /> Clear filters
          </Button>
        )}
      </div>

      {listQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="font-medium text-destructive">Failed to load movements</p>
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
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(m) => String(m.id)}
            pageSize={items.length || 1}
            emptyTitle="No movements found"
            emptyDescription="Try a different search term, widen the date range, or clear the filters."
            onRowClick={(m) => navigate(`/products/${m.product_id}`)}
          />
          <PaginationFooter
            page={page}
            totalPages={totalPages}
            total={total}
            perPage={perPage}
            perPageOptions={PAGE_SIZES}
            noun="movements"
            onPageChange={setPage}
            onPerPageChange={setPerPage}
          />
        </>
      )}

      <StockOperationDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        operation="adjustment"
        warehouses={warehouses}
        variant={null}
        warehouseId={null}
      />
    </div>
  );
}