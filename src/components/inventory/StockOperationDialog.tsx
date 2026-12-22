/**
 * StockOperationDialog — the single form behind all four stock operations:
 * entry, exit, adjustment and warehouse transfer.
 *
 * It posts to POST /api/my/v1/inventory (see packages/v1/inventory). All
 * server-side validation rules are mirrored here for fast feedback, but the
 * backend remains authoritative and its error messages are surfaced verbatim.
 *
 * The dialog can be opened with a pre-selected variant (from a stock table
 * row or a product detail page) or without one (global "new operation"
 * button), in which case it offers a product search picker.
 */

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ClipboardEdit,
  Loader2,
  Package,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { useProducts } from "@/hooks/useCatalog";
import { useStockOperation, useVariantInventory } from "@/hooks/useInventory";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  ApiInventoryOperationResult,
  ApiWarehouse,
  InventoryOperation,
} from "@/lib/api";

interface SelectedVariant {
  variantId: number;
  productName: string;
  sku: string;
}

interface StockOperationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Initial operation (the entry-point button decides which form opens). */
  operation: InventoryOperation;
  /** Active warehouse registry from the inventory list response. */
  warehouses: ApiWarehouse[];
  /** Pre-selected variant (table row / product detail). Omit for the picker. */
  variant?: SelectedVariant | null;
  /** Pre-selected source warehouse id (table row). */
  warehouseId?: number | null;
  onDone?: (result: ApiInventoryOperationResult) => void;
}

const OPERATIONS: {
  value: InventoryOperation;
  label: string;
  icon: typeof ArrowDownToLine;
  hint: string;
}[] = [
  {
    value: "entry",
    label: "Entry",
    icon: ArrowDownToLine,
    hint: "Add stock to a warehouse — purchase receipt, customer return or stock count.",
  },
  {
    value: "exit",
    label: "Exit",
    icon: ArrowUpFromLine,
    hint: "Remove stock from a warehouse — damage, breakage or stock count.",
  },
  {
    value: "adjustment",
    label: "Adjust",
    icon: ClipboardEdit,
    hint: "Correct recorded stock to a physical count. Posts an ADJ correction document.",
  },
  {
    value: "transfer",
    label: "Transfer",
    icon: ArrowLeftRight,
    hint: "Move stock between two warehouses.",
  },
];

const ENTRY_TYPES = [
  { value: "purchase", label: "Purchase receipt" },
  { value: "sale_return", label: "Customer return" },
  { value: "count", label: "Stock count" },
];

const EXIT_TYPES = [
  { value: "damage", label: "Damage / breakage" },
  { value: "count", label: "Stock count" },
];

const ADJUSTMENT_REASONS = [
  { value: "damage", label: "Damage" },
  { value: "theft", label: "Theft" },
  { value: "count_correction", label: "Count correction" },
  { value: "sample", label: "Sample / demo" },
  { value: "other", label: "Other" },
];

const CONFIRM_LABEL: Record<InventoryOperation, string> = {
  entry: "Post stock entry",
  exit: "Post stock exit",
  adjustment: "Post adjustment",
  transfer: "Transfer stock",
};

export function StockOperationDialog({
  open,
  onOpenChange,
  operation: initialOperation,
  warehouses,
  variant,
  warehouseId,
  onDone,
}: StockOperationDialogProps) {
  const [operation, setOperation] = useState<InventoryOperation>(initialOperation);
  const [selected, setSelected] = useState<SelectedVariant | null>(variant ?? null);
  const [fromWarehouse, setFromWarehouse] = useState<string>("");
  const [toWarehouse, setToWarehouse] = useState<string>("");
  const [movementType, setMovementType] = useState<string>("count");
  const [reason, setReason] = useState<string>("");
  const [qtyStr, setQtyStr] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  const stockMutation = useStockOperation();

  // Default warehouse: explicit prop > default warehouse > first active.
  const defaultWarehouseId = useMemo(() => {
    if (warehouseId) return String(warehouseId);
    const def = warehouses.find((w) => w.is_default);
    if (def) return String(def.id);
    return warehouses.length > 0 ? String(warehouses[0].id) : "";
  }, [warehouseId, warehouses]);

  // Reset the form whenever the dialog opens or the entry-point changes.
  useEffect(() => {
    if (!open) return;
    setOperation(initialOperation);
    setSelected(variant ?? null);
    setFromWarehouse(defaultWarehouseId);
    setToWarehouse("");
    setMovementType(initialOperation === "exit" ? "damage" : "count");
    setReason("");
    setQtyStr("");
    setNote("");
    setQuery("");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialOperation, variant?.variantId, defaultWarehouseId]);

  // Keep movement_type valid when the operation changes inside the dialog.
  useEffect(() => {
    if (operation === "exit") setMovementType("damage");
    else if (operation === "entry") setMovementType("count");
  }, [operation]);

  // Product picker (only when no variant was pre-selected).
  const needsPicker = !selected;
  const pickerQuery = useProducts(
    needsPicker && open ? { q: query.trim() || undefined, per_page: 8 } : undefined,
  );

  // Current stock levels for the selected variant (context hint).
  const levelsQuery = useVariantInventory(selected?.variantId);
  const levelRows = levelsQuery.data?.items ?? [];
  const fromLevel = levelRows.find(
    (r) => String(r.warehouse_id) === fromWarehouse,
  );
  const toLevel = levelRows.find((r) => String(r.warehouse_id) === toWarehouse);

  function pickProduct(productId: number) {
    const product = pickerQuery.data?.items.find((p) => p.id === productId);
    if (!product || !product.variant) return;
    setSelected({
      variantId: product.variant.id,
      productName: product.name,
      sku: product.variant.sku,
    });
    setError(null);
  }

  function validate(): string | null {
    if (!selected) return "Select a product first.";
    const qty = Number(qtyStr);
    if (qtyStr.trim() === "" || !Number.isFinite(qty)) {
      return "Enter a quantity.";
    }
    if (operation !== "adjustment" && qty <= 0) {
      return "Quantity must be greater than 0.";
    }
    if (operation === "adjustment" && qty === 0) {
      return "Adjustment quantity cannot be 0.";
    }
    if (!fromWarehouse) return "Select a source warehouse.";
    if (operation === "transfer") {
      if (!toWarehouse) return "Select a destination warehouse.";
      if (toWarehouse === fromWarehouse) {
        return "Source and destination warehouses must differ.";
      }
    }
    if (operation === "adjustment" && !reason) {
      return "Select an adjustment reason.";
    }
    if (note.length > 2000) return "Note is too long (max 2000 characters).";
    return null;
  }

  function submit() {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);

    const qty = Number(qtyStr);
    const payload: Parameters<typeof stockMutation.mutate>[0] = {
      operation,
      variant_id: selected!.variantId,
      warehouse_id: Number(fromWarehouse),
      qty,
      note: note.trim() || undefined,
    };
    if (operation === "transfer") {
      payload.to_warehouse_id = Number(toWarehouse);
    } else if (operation === "entry" || operation === "exit") {
      payload.movement_type = movementType;
    } else if (operation === "adjustment") {
      payload.reason = reason;
    }

    stockMutation.mutate(payload, {
      onSuccess: (result) => {
        const name = result.product_name;
        if (operation === "transfer") {
          toast.success(
            `Transferred ${formatNumber(result.qty)} ${name} from ${result.from?.warehouse.name} to ${result.to?.warehouse.name}.`,
          );
        } else if (operation === "adjustment") {
          toast.success(
            `Adjustment ${result.adjustment?.number} posted — ${name}: ${formatNumber(result.qty_before ?? 0)} → ${formatNumber(result.qty_after ?? 0)}.`,
          );
        } else {
          toast.success(
            `Stock ${operation} posted — ${name}: ${formatNumber(result.qty_before ?? 0)} → ${formatNumber(result.qty_after ?? 0)}.`,
          );
        }
        onDone?.(result);
        onOpenChange(false);
      },
      onError: (err: Error) => {
        setError(err.message);
        toast.error(err.message);
      },
    });
  }

  const busy = stockMutation.isPending;
  const meta = OPERATIONS.find((o) => o.value === operation)!;

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <meta.icon className="h-5 w-5 text-primary" aria-hidden="true" />
            Stock operation
          </DialogTitle>
          <DialogDescription>{meta.hint}</DialogDescription>
        </DialogHeader>

        {/* Operation segmented control */}
        <div
          className="grid grid-cols-4 gap-1.5"
          role="group"
          aria-label="Operation type"
        >
          {OPERATIONS.map((op) => {
            const active = op.value === operation;
            return (
              <button
                key={op.value}
                type="button"
                aria-pressed={active}
                onClick={() => setOperation(op.value)}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-md border px-2 py-2 text-xs font-medium transition-colors",
                  active
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:bg-muted",
                )}
              >
                <op.icon className="h-4 w-4" aria-hidden="true" />
                {op.label}
              </button>
            );
          })}
        </div>

        {/* Variant selection */}
        {selected ? (
          <div className="flex items-center justify-between rounded-md border bg-muted/40 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Package className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{selected.productName}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {selected.sku}
                </p>
              </div>
            </div>
            {variant == null && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Change product"
                onClick={() => setSelected(null)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="stock-op-search">Product</Label>
            <div className="relative">
              <Search
                className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="stock-op-search"
                name="stock-op-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search products by name or SKU…"
                className="pl-8"
                autoComplete="off"
              />
            </div>
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-1">
              {pickerQuery.isPending && (
                <div className="space-y-1 p-1">
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                </div>
              )}
              {pickerQuery.isError && (
                <p className="p-2 text-sm text-destructive">
                  Could not load products.{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => pickerQuery.refetch()}
                  >
                    Retry
                  </button>
                </p>
              )}
              {pickerQuery.data && pickerQuery.data.items.length === 0 && (
                <p className="p-2 text-sm text-muted-foreground">
                  No products match “{query}”.
                </p>
              )}
              {pickerQuery.data?.items.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => pickProduct(p.id)}
                  disabled={!p.variant}
                  className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {p.variant?.sku ?? "no variant"}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatNumber(p.qty_on_hand)} on hand
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Current stock context */}
        {selected && levelsQuery.data && (
          <div className="rounded-md border bg-background px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Current levels</span>
            {levelRows.length === 0 && <span> — no stock recorded yet.</span>}
            {levelRows.map((r) => (
              <span key={r.warehouse_id} className="ml-2">
                {r.warehouse.name}:{" "}
                <span
                  className={cn(
                    "font-mono",
                    r.is_low_stock ? "text-warning" : "text-foreground",
                  )}
                >
                  {formatNumber(r.qty_on_hand)}
                </span>
                {r.qty_reserved > 0 && (
                  <span> ({formatNumber(r.qty_reserved)} reserved)</span>
                )}
              </span>
            ))}
          </div>
        )}

        {/* Warehouse selection */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="stock-op-from">
              {operation === "transfer" ? "From warehouse" : "Warehouse"}
            </Label>
            <Select value={fromWarehouse} onValueChange={setFromWarehouse}>
              <SelectTrigger id="stock-op-from" name="stock-op-from">
                <SelectValue placeholder="Select warehouse" />
              </SelectTrigger>
              <SelectContent>
                {warehouses.map((w) => (
                  <SelectItem key={w.id} value={String(w.id)}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {operation !== "transfer" && fromLevel && (
              <p className="text-xs text-muted-foreground">
                Available:{" "}
                <span className="font-mono text-foreground">
                  {formatNumber(fromLevel.available)}
                </span>
              </p>
            )}
          </div>

          {operation === "transfer" && (
            <div className="space-y-1.5">
              <Label htmlFor="stock-op-to">To warehouse</Label>
              <Select value={toWarehouse} onValueChange={setToWarehouse}>
                <SelectTrigger id="stock-op-to" name="stock-op-to">
                  <SelectValue placeholder="Select destination" />
                </SelectTrigger>
                <SelectContent>
                  {warehouses.map((w) => (
                    <SelectItem key={w.id} value={String(w.id)}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {toLevel && (
                <p className="text-xs text-muted-foreground">
                  Available:{" "}
                  <span className="font-mono text-foreground">
                    {formatNumber(toLevel.available)}
                  </span>
                </p>
              )}
            </div>
          )}
        </div>

        {/* Movement type / reason */}
        {(operation === "entry" || operation === "exit") && (
          <div className="space-y-1.5">
            <Label htmlFor="stock-op-movement">
              {operation === "entry" ? "Entry type" : "Exit type"}
            </Label>
            <Select value={movementType} onValueChange={setMovementType}>
              <SelectTrigger id="stock-op-movement" name="stock-op-movement">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(operation === "entry" ? ENTRY_TYPES : EXIT_TYPES).map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {operation === "adjustment" && (
          <div className="space-y-1.5">
            <Label htmlFor="stock-op-reason">Reason (required)</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger id="stock-op-reason" name="stock-op-reason">
                <SelectValue placeholder="Select a reason" />
              </SelectTrigger>
              <SelectContent>
                {ADJUSTMENT_REASONS.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Quantity */}
        <div className="space-y-1.5">
          <Label htmlFor="stock-op-qty">
            {operation === "adjustment"
              ? "Quantity change (signed, use − for shrinkage)"
              : "Quantity"}
          </Label>
          <Input
            id="stock-op-qty"
            name="stock-op-qty"
            type="number"
            step="0.001"
            min={operation === "adjustment" ? undefined : "0.001"}
            value={qtyStr}
            onChange={(e) => setQtyStr(e.target.value)}
            placeholder={operation === "adjustment" ? "e.g. -3 or 5" : "0"}
            inputMode="decimal"
          />
        </div>

        {/* Note */}
        <div className="space-y-1.5">
          <Label htmlFor="stock-op-note">Note (optional)</Label>
          <textarea
            id="stock-op-note"
            name="stock-op-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="Reference, supplier invoice, count sheet…"
            className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={busy || !selected}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            {CONFIRM_LABEL[operation]}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export type { SelectedVariant };