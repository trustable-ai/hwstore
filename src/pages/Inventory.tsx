/**
 * Inventory — live stock levels from /api/my/v1/inventory.
 *
 * The single source of truth for stock is the backend inventory endpoint:
 * per-warehouse on-hand / reserved / available quantities, reorder points,
 * low-stock + out-of-stock alert counters and the active warehouse registry.
 *
 * This page provides the inventory dashboard (alert counters), the product
 * stock table with availability and minimum-stock indicators, server-driven
 * filters (search, warehouse, low-stock, zero-stock, sort), pagination, and
 * the four stock operations (entry / exit / adjustment / transfer) via the
 * StockOperationDialog. Row click opens the product, which shows its complete
 * stock history.
 */

import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  ClipboardEdit,
  Plus,
  Search,
  Warehouse,
} from "lucide-react";

import { StockOperationDialog, type SelectedVariant } from "@/components/inventory/StockOperationDialog";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { PaginationFooter } from "@/components/shared/PaginationFooter";
import { StatCard } from "@/components/shared/StatCard";
import { StockBadge } from "@/components/shared/StatusBadge";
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
import { useInventoryLevels } from "@/hooks/useInventory";
import type {
  ApiInventoryItem,
  InventoryListParams,
  InventoryOperation,
} from "@/lib/api";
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

interface DialogState {
  open: boolean;
  operation: InventoryOperation;
  variant: SelectedVariant | null;
  warehouseId: number | null;
}

export default function Inventory() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const debouncedQuery = useDebounced(query);
  const [warehouse, setWarehouse] = useState(searchParams.get("wh") ?? "all");
  const [lowStock, setLowStock] = useState(searchParams.get("low") === "1");
  const [includeZero, setIncludeZero] = useState(searchParams.get("zero") !== "0");
  const [sort, setSort] = useState<NonNullable<InventoryListParams["sort"]>>("product");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const [dialog, setDialog] = useState<DialogState>({
    open: false,
    operation: "entry",
    variant: null,
    warehouseId: null,
  });

  // Keep URL params in sync so filtered views are shareable/bookmarkable.
  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery) next.set("q", debouncedQuery);
    if (warehouse !== "all") next.set("wh", warehouse);
    if (lowStock) next.set("low", "1");
    if (!includeZero) next.set("zero", "0");
    setSearchParams(next, { replace: true });
  }, [debouncedQuery, warehouse, lowStock, includeZero, setSearchParams]);

  // Reset to page 1 whenever the query shape changes.
  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, warehouse, lowStock, includeZero, sort, order, perPage]);

  const listParams = useMemo<InventoryListParams>(
    () => ({
      q: debouncedQuery || undefined,
      warehouse_id: warehouse !== "all" ? Number(warehouse) : undefined,
      low_stock: lowStock || undefined,
      include_zero: includeZero,
      sort,
      order,
      page,
      per_page: perPage,
    }),
    [debouncedQuery, warehouse, lowStock, includeZero, sort, order, page, perPage],
  );

  const listQuery = useInventoryLevels(listParams);

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = listQuery.data?.total_pages ?? 1;
  const summary = listQuery.data?.summary;
  const warehouses = listQuery.data?.warehouses ?? [];

  const lowCount = summary?.low_stock_count ?? 0;
  const outCount = summary?.out_of_stock_count ?? 0;

  function openOperation(
    operation: DialogState["operation"],
    row?: ApiInventoryItem,
  ) {
    setDialog({
      open: true,
      operation,
      variant: row
        ? { variantId: row.variant_id, productName: row.product_name, sku: row.sku }
        : null,
      warehouseId: row ? row.warehouse_id : null,
    });
  }

  const columns: Column<ApiInventoryItem>[] = [
    {
      key: "product",
      header: "Product",
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{r.product_name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{r.sku}</p>
        </div>
      ),
    },
    {
      key: "warehouse",
      header: "Warehouse",
      render: (r) => (
        <span className="text-sm text-muted-foreground">{r.warehouse.name}</span>
      ),
    },
    {
      key: "on_hand",
      header: "On hand",
      render: (r) => (
        <span className="font-semibold tabular-nums">
          {formatNumber(r.qty_on_hand)}{" "}
          <span className="font-normal text-muted-foreground">
            {r.unit?.code ?? ""}
          </span>
        </span>
      ),
    },
    {
      key: "available",
      header: "Available",
      render: (r) => (
        <span className="tabular-nums">
          {formatNumber(r.available)}
          {r.qty_reserved > 0 && (
            <span className="ml-1 text-xs text-muted-foreground">
              ({formatNumber(r.qty_reserved)} res.)
            </span>
          )}
        </span>
      ),
    },
    {
      key: "reorder",
      header: "Reorder at",
      render: (r) => (
        <span className="tabular-nums text-muted-foreground">
          {formatNumber(r.reorder_point)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (r) => <StockBadge stock={r.available} reorderLevel={r.reorder_point} />,
    },
    {
      key: "updated",
      header: "Updated",
      render: (r) => (
        <span className="text-xs text-muted-foreground">
          {formatDateTime(r.updated_at)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      className: "w-40",
      render: (r) => (
        <div
          className="flex items-center justify-end gap-0.5"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => openOperation("entry", r)}
            aria-label={`Stock entry for ${r.product_name}`}
            title="Stock entry"
          >
            <ArrowDownToLine className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => openOperation("exit", r)}
            aria-label={`Stock exit for ${r.product_name}`}
            title="Stock exit"
          >
            <ArrowUpFromLine className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => openOperation("adjustment", r)}
            aria-label={`Adjust stock for ${r.product_name}`}
            title="Adjust stock"
          >
            <ClipboardEdit className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => openOperation("transfer", r)}
            aria-label={`Transfer stock for ${r.product_name}`}
            title="Transfer stock"
          >
            <ArrowLeftRight className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        description={
          listQuery.isPending
            ? "Loading stock levels…"
            : `${formatNumber(total)} stock records across ${warehouses.length} warehouses`
        }
        actions={
          <Button onClick={() => openOperation("entry")}>
            <Plus /> New stock operation
          </Button>
        }
      />

      {/* Inventory dashboard — alert counters from the backend summary. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Stock records"
          value={formatNumber(total)}
          icon={Boxes}
        />
        <StatCard
          label="Low stock"
          value={formatNumber(lowCount)}
          icon={AlertTriangle}
          tone="warning"
        />
        <StatCard
          label="Out of stock"
          value={formatNumber(outCount)}
          icon={AlertTriangle}
          tone="destructive"
        />
        <StatCard
          label="Warehouses"
          value={String(warehouses.length)}
          icon={Warehouse}
          tone="info"
        />
      </div>

      {/* Low-stock alert banner. */}
      {!listQuery.isPending && (lowCount > 0 || outCount > 0) && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold text-warning">Stock alert:</span>{" "}
            {lowCount > 0 && (
              <span>
                {formatNumber(lowCount)} item{lowCount === 1 ? "" : "s"} at or below
                reorder point
              </span>
            )}
            {lowCount > 0 && outCount > 0 && <span>, </span>}
            {outCount > 0 && (
              <span>
                {formatNumber(outCount)} out of stock
              </span>
            )}
            .
          </p>
          <Button
            variant="outline"
            size="sm"
            className={cn(!lowStock && "border-warning/50 text-warning hover:bg-warning/10")}
            onClick={() => setLowStock(true)}
          >
            Review low stock
          </Button>
        </div>
      )}

      {/* Filters. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="inventory-search"
            name="q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search product or SKU…"
            aria-label="Search inventory"
            className="pl-9"
          />
        </div>
        <Select value={warehouse} onValueChange={setWarehouse}>
          <SelectTrigger className="w-44" aria-label="Filter by warehouse">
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
        <div className="flex items-center gap-2">
          <input
            id="inventory-low-stock"
            name="low_stock"
            type="checkbox"
            checked={lowStock}
            onChange={(e) => setLowStock(e.target.checked)}
            className="h-4 w-4 rounded border-input accent-primary"
          />
          <label
            htmlFor="inventory-low-stock"
            className="cursor-pointer text-sm text-muted-foreground"
          >
            Low stock only
          </label>
        </div>
        <div className="flex items-center gap-2">
          <input
            id="inventory-include-zero"
            name="include_zero"
            type="checkbox"
            checked={includeZero}
            onChange={(e) => setIncludeZero(e.target.checked)}
            className="h-4 w-4 rounded border-input accent-primary"
          />
          <label
            htmlFor="inventory-include-zero"
            className="cursor-pointer text-sm text-muted-foreground"
          >
            Include zero stock
          </label>
        </div>
        <Select
          value={sort}
          onValueChange={(value) => setSort(value as NonNullable<InventoryListParams["sort"]>)}
        >
          <SelectTrigger className="w-40" aria-label="Sort inventory">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="product">Sort: Product</SelectItem>
            <SelectItem value="sku">Sort: SKU</SelectItem>
            <SelectItem value="qty">Sort: On hand</SelectItem>
            <SelectItem value="available">Sort: Available</SelectItem>
            <SelectItem value="warehouse">Sort: Warehouse</SelectItem>
            <SelectItem value="updated">Sort: Updated</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => setOrder(order === "asc" ? "desc" : "asc")}
          aria-label={order === "asc" ? "Sort descending" : "Sort ascending"}
          title={order === "asc" ? "Ascending" : "Descending"}
        >
          {order === "asc" ? (
            <span className="text-sm font-semibold">↑</span>
          ) : (
            <span className="text-sm font-semibold">↓</span>
          )}
        </Button>
      </div>

      {listQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="font-medium text-destructive">Failed to load inventory</p>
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
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(r) => `${r.warehouse_id}-${r.variant_id}`}
            pageSize={items.length || 1}
            emptyTitle="No stock records found"
            emptyDescription="Try a different search term, clear the filters, or post a stock entry."
            onRowClick={(r) => navigate(`/products/${r.product_id}`)}
          />
          <PaginationFooter
            page={page}
            totalPages={totalPages}
            total={total}
            perPage={perPage}
            perPageOptions={PAGE_SIZES}
            noun="stock records"
            onPageChange={setPage}
            onPerPageChange={setPerPage}
          />
        </>
      )}

      <StockOperationDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        operation={dialog.operation}
        warehouses={warehouses}
        variant={dialog.variant}
        warehouseId={dialog.warehouseId}
      />
    </div>
  );
}