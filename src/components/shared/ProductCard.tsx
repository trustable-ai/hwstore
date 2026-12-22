/**
 * ProductCard — reusable product card for grids (catalog, POS, selectors).
 *
 * Renders the API product shape (src/lib/api.ts): image, name, SKU, price,
 * stock state, packaging badge and barcode. Clicking the card (or the
 * optional action button) reports the product back to the caller.
 */

import { Package, ScanBarcode } from "lucide-react";

import { ProductImage } from "@/components/shared/ProductImage";
import { StockBadge } from "@/components/shared/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ApiProduct } from "@/lib/api";
import { formatCurrency, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

interface ProductCardProps {
  product: ApiProduct;
  onClick?: (product: ApiProduct) => void;
  /** Optional trailing control (e.g. an "Add" button in POS). */
  action?: (product: ApiProduct) => React.ReactNode;
  selected?: boolean;
  className?: string;
}

export function ProductCard({
  product,
  onClick,
  action,
  selected = false,
  className,
}: ProductCardProps) {
  const variant = product.variant;
  const available = product.available ?? 0;
  const reorder = variant?.reorder_point ?? 0;
  const out = available <= 0;

  return (
    <div
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick ? () => onClick(product) : undefined}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onClick(product);
              }
            }
          : undefined
      }
      className={cn(
        "group flex flex-col rounded-lg border bg-card p-3 text-left shadow-sm transition-all",
        onClick &&
          !out &&
          "cursor-pointer hover:border-primary hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]",
        onClick && out && "cursor-not-allowed opacity-60",
        selected && "border-primary ring-2 ring-ring",
        className,
      )}
    >
      <div className="relative">
        <ProductImage
          src={product.image_url}
          alt={product.name}
          className={cn(
            "mb-2 h-20 w-full rounded-md",
            out ? "bg-destructive/10" : "bg-muted",
          )}
          iconClassName="h-7 w-7"
        />
        {variant?.is_package && (
          <Badge
            variant="info"
            className="absolute right-1.5 top-1.5 gap-1"
            title={`Predefined package of ${variant.pack_qty} units`}
          >
            <Package className="h-3 w-3" aria-hidden="true" />
            ×{variant.pack_qty}
          </Badge>
        )}
      </div>
      <p className="line-clamp-2 min-h-[2.5rem] text-sm font-medium leading-snug">
        {product.name}
      </p>
      <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
        {variant?.sku ?? "—"}
        {variant?.uom ? ` · ${variant.uom.code}` : ""}
      </p>
      {product.barcode && (
        <p className="mt-0.5 flex items-center gap-1 truncate font-mono text-[11px] text-muted-foreground">
          <ScanBarcode className="h-3 w-3 shrink-0" aria-hidden="true" />
          {product.barcode}
        </p>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-sm font-bold tabular-nums">
          {formatCurrency(variant?.retail_price ?? 0)}
        </span>
        {action ? (
          action(product)
        ) : out ? (
          <Badge variant="destructive">Out</Badge>
        ) : available <= reorder ? (
          <Badge variant="warning">{formatNumber(available)} left</Badge>
        ) : (
          <StockBadge stock={available} reorderLevel={reorder} />
        )}
      </div>
    </div>
  );
}

/** Compact row used inside selectors and lookup results. */
export function ProductRow({
  product,
  onClick,
  trailing,
}: {
  product: ApiProduct;
  onClick?: (product: ApiProduct) => void;
  trailing?: React.ReactNode;
}) {
  const variant = product.variant;
  return (
    <button
      type="button"
      onClick={onClick ? () => onClick(product) : undefined}
      className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ProductImage
        src={product.image_url}
        alt={product.name}
        className="h-9 w-9 shrink-0 rounded-md bg-muted"
        iconClassName="h-4 w-4"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{product.name}</p>
        <p className="truncate font-mono text-[11px] text-muted-foreground">
          {variant?.sku ?? "—"}
          {product.barcode ? ` · ${product.barcode}` : ""}
        </p>
      </div>
      <span className="shrink-0 text-sm font-semibold tabular-nums">
        {formatCurrency(variant?.retail_price ?? 0)}
      </span>
      {trailing}
    </button>
  );
}

/** Small button used by POS-style cards. */
export function AddButton({
  disabled,
  onClick,
  label,
}: {
  disabled?: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-label={label}
    >
      Add
    </Button>
  );
}