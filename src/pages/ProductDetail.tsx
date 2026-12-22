/**
 * ProductDetail — full product view backed by /api/my/v1/products/{id}.
 *
 * Shows the variant selector, pricing (cost / retail / minimum / margin /
 * VAT), packaging, stock, registered barcodes (assign / disable / delete),
 * alternative product codes, and edit + archive actions. All data comes
 * from the PostgreSQL catalog through the actions; no mock data here.
 */

import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  Archive,
  ArrowLeft,
  Barcode as BarcodeIcon,
  History,
  Loader2,
  Package,
  Pencil,
  Plus,
  ScanBarcode,
  Tags,
  Trash2,
  Truck,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/PageHeader";
import { ProductFormDialog } from "@/components/shared/ProductFormDialog";
import { ProductImage } from "@/components/shared/ProductImage";
import { StockBadge } from "@/components/shared/StatusBadge";
import {
  MOVEMENT_TYPE_LABELS,
  MOVEMENT_TYPE_VARIANT,
} from "@/components/inventory/movementMeta";
import { useProductMovements, useVariantInventory } from "@/hooks/useInventory";
import {
  useArchiveProduct,
  useAssignBarcode,
  useDeleteBarcode,
  useProduct,
  useUpdateBarcode,
  useUpdateProduct,
} from "@/hooks/useCatalog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import type { AltCodeKind, ApiVariant } from "@/lib/api";
import { formatCurrency, formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const SYMBOLOGIES = ["EAN13", "EAN8", "CODE128", "QR", "INTERNAL"];

const ALT_KIND_LABEL: Record<AltCodeKind, string> = {
  manufacturer: "Manufacturer",
  supplier: "Supplier",
  internal: "Internal",
};

export default function ProductDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const productId = Number(id);
  const productQuery = useProduct(Number.isFinite(productId) ? productId : undefined);

  const [selectedVariantId, setSelectedVariantId] = useState<number | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [barcodeDialogOpen, setBarcodeDialogOpen] = useState(false);
  const [altCodesOpen, setAltCodesOpen] = useState(false);
  const [archiveConfirm, setArchiveConfirm] = useState(false);

  const archiveProduct = useArchiveProduct();
  const product = productQuery.data;

  const variant: ApiVariant | null = useMemo(() => {
    if (!product) return null;
    const variants = product.variants;
    if (variants.length === 0) return null;
    return (
      variants.find((v) => v.id === selectedVariantId) ?? variants[0]
    );
  }, [product, selectedVariantId]);

  // Live stock levels (per warehouse) + complete movement history, both from
  // the backend inventory APIs. Hooks run unconditionally; they are disabled
  // until a product/variant is resolved.
  const inventoryQuery = useVariantInventory(variant?.id);
  const movementsQuery = useProductMovements(product?.id, 8);
  const warehouseRows = inventoryQuery.data?.items ?? [];
  const movements = movementsQuery.data?.items ?? [];

  if (productQuery.isPending) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  if (productQuery.isError || !product) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <Package className="h-12 w-12 text-muted-foreground/40" aria-hidden="true" />
        <h1 className="mt-4 text-xl font-semibold">Product not found</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {productQuery.error instanceof Error
            ? productQuery.error.message
            : "The product you are looking for does not exist."}
        </p>
        <Button asChild className="mt-6" variant="outline">
          <Link to="/products">Back to products</Link>
        </Button>
      </div>
    );
  }

  const margin = variant ? variant.retail_price - variant.cost_price : 0;
  const marginPct =
    variant && variant.retail_price > 0
      ? ((margin / variant.retail_price) * 100).toFixed(1)
      : "0.0";

  const handleArchive = () => {
    archiveProduct.mutate(product.id, {
      onSuccess: () => {
        toast.success("Product archived");
        navigate("/products");
      },
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Archive failed"),
    });
  };

  return (
    <div className="space-y-6">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => navigate(-1)}
        className="-ml-2"
      >
        <ArrowLeft /> Back
      </Button>

      <PageHeader
        title={product.name}
        description={`${product.brand?.name ?? "Unbranded"} · ${product.category.name}${
          variant ? ` · SKU ${variant.sku}` : ""
        }`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setArchiveConfirm(true)}
              disabled={product.is_archived}
            >
              <Archive /> {product.is_archived ? "Archived" : "Archive"}
            </Button>
            <Button onClick={() => setEditOpen(true)}>
              <Pencil /> Edit product
            </Button>
          </>
        }
      />

      {product.is_sample_data && (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
          <Badge variant="warning" className="mt-0.5 shrink-0">
            Sample data
          </Badge>
          <p className="text-muted-foreground">
            This product comes from the initial image sheet: prices, stock and
            shelf location are illustrative sample values. Brand and barcode
            are not known from the image.
          </p>
        </div>
      )}

      {product.is_archived && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-muted-foreground">
          This product is archived and hidden from the catalog. Restore it by
          editing and clearing the archive state from the list view.
        </div>
      )}

      {/* Variant selector */}
      {product.variants.length > 1 && (
        <div
          className="flex flex-wrap gap-2"
          role="tablist"
          aria-label="Product variants"
        >
          {product.variants.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={variant?.id === v.id}
              onClick={() => setSelectedVariantId(v.id)}
              className={cn(
                "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
                variant?.id === v.id
                  ? "border-primary bg-primary/10 text-foreground"
                  : "hover:bg-accent",
              )}
            >
              {v.sku}
              {v.is_package ? ` · pack ×${v.pack_qty}` : ""}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Overview</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {product.description && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {product.description}
              </p>
            )}
            <Separator />
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Category</dt>
                <dd className="mt-0.5 font-medium">{product.category.name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Brand</dt>
                <dd className="mt-0.5 font-medium">
                  {product.brand?.name ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Unit</dt>
                <dd className="mt-0.5 font-medium">
                  {variant?.uom ? `${variant.uom.name} (${variant.uom.code})` : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">VAT rate</dt>
                <dd className="mt-0.5 font-medium">{product.tax_rate}%</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Shelf location</dt>
                <dd className="mt-0.5 font-mono font-medium">
                  {variant?.shelf_location ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Packaging</dt>
                <dd className="mt-0.5 font-medium">
                  {variant?.is_package
                    ? `Package of ${variant.pack_qty}`
                    : "Sold individually"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Added</dt>
                <dd className="mt-0.5 font-medium">
                  {formatDate(product.created_at)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="mt-0.5">
                  <Badge
                    variant={product.is_active ? "success" : "muted"}
                    className="capitalize"
                  >
                    {product.is_active ? "Active" : "Inactive"}
                  </Badge>
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Photo</CardTitle>
            </CardHeader>
            <CardContent>
              <ProductImage
                src={product.images.find((i) => i.is_primary)?.url ?? null}
                alt={
                  product.images.length
                    ? `${product.name} product photo`
                    : `${product.name} — no photo available`
                }
                className="aspect-square w-full rounded-md"
                iconClassName="h-10 w-10"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Pricing</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Purchase cost</span>
                <span className="font-medium tabular-nums">
                  {formatCurrency(variant?.cost_price ?? 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Retail price</span>
                <span className="text-lg font-bold tabular-nums">
                  {formatCurrency(variant?.retail_price ?? 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Minimum price</span>
                <span className="font-medium tabular-nums">
                  {variant?.min_price != null
                    ? formatCurrency(variant.min_price)
                    : "No floor"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Margin</span>
                <span className="font-semibold text-success tabular-nums">
                  {formatCurrency(margin)} ({marginPct}%)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">VAT ({product.tax_rate}%)</span>
                <span className="font-medium tabular-nums">
                  {formatCurrency((variant?.retail_price ?? 0) * (product.tax_rate / 100))}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Stock</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Available</span>
                <span className="text-lg font-bold tabular-nums">
                  {formatNumber(variant?.available ?? 0)}{" "}
                  {variant?.uom?.code ?? ""}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">On hand</span>
                <span className="tabular-nums">
                  {formatNumber(variant?.qty_on_hand ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Reserved</span>
                <span className="tabular-nums">
                  {formatNumber(variant?.qty_reserved ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Reorder point</span>
                <span className="tabular-nums">
                  {formatNumber(variant?.reorder_point ?? 0)}
                </span>
              </div>
              <StockBadge
                stock={variant?.available ?? 0}
                reorderLevel={variant?.reorder_point ?? 0}
              />
              {variant && (
                <div className="space-y-1.5 border-t pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    By warehouse
                  </p>
                  {inventoryQuery.isPending ? (
                    <Skeleton className="h-10 w-full" />
                  ) : warehouseRows.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No stock recorded in any warehouse yet.
                    </p>
                  ) : (
                    warehouseRows.map((row) => (
                      <div
                        key={row.warehouse_id}
                        className="flex items-center justify-between"
                      >
                        <span className="text-muted-foreground">
                          {row.warehouse.name}
                        </span>
                        <span className="flex items-center gap-2 tabular-nums">
                          {formatNumber(row.qty_on_hand)}
                          {row.is_low_stock && (
                            <Badge variant="warning">Low</Badge>
                          )}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
              <Button asChild variant="outline" className="w-full">
                <Link to="/purchase-orders">
                  <Truck /> Reorder
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Stock history — complete movement ledger for this product. */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4" aria-hidden="true" />
            Stock history
          </CardTitle>
          <Button asChild variant="outline" size="sm">
            <Link to={`/stock-movements?product_id=${product.id}`}>
              View full history
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {movementsQuery.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : movementsQuery.isError ? (
            <p className="py-6 text-center text-sm text-destructive">
              Failed to load stock history.
            </p>
          ) : movements.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No stock movements recorded for this product yet.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {movements.map((m) => (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5"
                >
                  <span className="w-32 shrink-0 text-xs text-muted-foreground">
                    {formatDateTime(m.created_at)}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {m.sku}
                  </span>
                  <Badge
                    variant={MOVEMENT_TYPE_VARIANT[m.movement_type] ?? "muted"}
                    className="capitalize"
                  >
                    {MOVEMENT_TYPE_LABELS[m.movement_type] ?? m.movement_type}
                  </Badge>
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      m.qty >= 0 ? "text-success" : "text-destructive",
                    )}
                  >
                    {m.qty > 0 ? "+" : ""}
                    {formatNumber(m.qty)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {m.warehouse.name}
                  </span>
                  {m.document_number && (
                    <span className="ml-auto font-mono text-xs text-muted-foreground">
                      {m.document_number}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Barcodes */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            <BarcodeIcon className="h-4 w-4" aria-hidden="true" />
            Barcodes
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            disabled={!variant}
            onClick={() => setBarcodeDialogOpen(true)}
          >
            <Plus /> Assign barcode
          </Button>
        </CardHeader>
        <CardContent>
          {!variant || (variant.barcodes ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No barcodes registered for this variant yet.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {(variant.barcodes ?? []).map((barcode) => (
                <BarcodeRow
                  key={barcode.id}
                  barcode={barcode}
                  variantId={variant.id}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Alternative codes */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            <Tags className="h-4 w-4" aria-hidden="true" />
            Alternative product codes
          </CardTitle>
          <Button variant="outline" size="sm" onClick={() => setAltCodesOpen(true)}>
            <Pencil /> Manage codes
          </Button>
        </CardHeader>
        <CardContent>
          {!variant || (variant.alt_codes ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No alternative codes. Manufacturer, supplier or internal codes
              added here also resolve in barcode scans.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {(variant.alt_codes ?? []).map((alt) => (
                <li
                  key={`${alt.id ?? alt.code}`}
                  className="flex items-center gap-3 py-2.5"
                >
                  <ScanBarcode
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="font-mono font-medium">{alt.code}</span>
                  <Badge variant="info">{ALT_KIND_LABEL[alt.kind]}</Badge>
                  {alt.label && (
                    <span className="text-muted-foreground">{alt.label}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Dialogs */}
      <ProductFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        product={product}
      />

      <AssignBarcodeDialog
        open={barcodeDialogOpen}
        onOpenChange={setBarcodeDialogOpen}
        variantId={variant?.id}
      />

      <AltCodesDialog
        open={altCodesOpen}
        onOpenChange={setAltCodesOpen}
        productId={product.id}
        variant={variant}
      />

      <Dialog open={archiveConfirm} onOpenChange={setArchiveConfirm}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Archive “{product.name}”?</DialogTitle>
            <DialogDescription>
              The product will be hidden from the catalog and POS. Existing
              sales history is preserved. You can restore it later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setArchiveConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={archiveProduct.isPending}
              onClick={handleArchive}
            >
              {archiveProduct.isPending ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Archive />
              )}
              Archive product
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BarcodeRow({
  barcode,
  variantId,
}: {
  barcode: {
    id: number;
    code: string;
    symbology: string;
    is_primary: boolean;
    label: string | null;
    status: string;
  };
  variantId: number;
}) {
  const updateBarcode = useUpdateBarcode();
  const deleteBarcode = useDeleteBarcode();

  const toggleStatus = () => {
    const next = barcode.status === "active" ? "disabled" : "active";
    updateBarcode.mutate(
      { id: barcode.id, status: next },
      {
        onSuccess: () => toast.success(`Barcode ${next}`),
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Update failed"),
      },
    );
  };

  const makePrimary = () => {
    updateBarcode.mutate(
      { id: barcode.id, is_primary: true },
      {
        onSuccess: () => toast.success("Primary barcode updated"),
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Update failed"),
      },
    );
  };

  const remove = () => {
    deleteBarcode.mutate(barcode.id, {
      onSuccess: () => toast.success("Barcode removed"),
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Delete failed"),
    });
  };

  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <span className="font-mono font-medium">{barcode.code}</span>
      <Badge variant="muted">{barcode.symbology}</Badge>
      {barcode.is_primary && <Badge variant="info">Primary</Badge>}
      <Badge
        variant={
          barcode.status === "active"
            ? "success"
            : barcode.status === "printed"
              ? "warning"
              : "muted"
        }
        className="capitalize"
      >
        {barcode.status}
      </Badge>
      {barcode.label && (
        <span className="text-muted-foreground">{barcode.label}</span>
      )}
      <span className="ml-auto flex items-center gap-1">
        {!barcode.is_primary && barcode.status === "active" && (
          <Button variant="ghost" size="sm" onClick={makePrimary}>
            Make primary
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={toggleStatus}>
          {barcode.status === "active" ? "Disable" : "Enable"}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Delete barcode ${barcode.code}`}
          onClick={remove}
        >
          <Trash2 />
        </Button>
      </span>
    </li>
  );
}

function AssignBarcodeDialog({
  open,
  onOpenChange,
  variantId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  variantId?: number;
}) {
  const assign = useAssignBarcode();
  const [code, setCode] = useState("");
  const [symbology, setSymbology] = useState("EAN13");
  const [label, setLabel] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);

  const submit = () => {
    if (!variantId) return;
    assign.mutate(
      {
        variant_id: variantId,
        code: code.trim(),
        symbology,
        label: label.trim() || undefined,
        is_primary: isPrimary,
      },
      {
        onSuccess: () => {
          toast.success("Barcode assigned");
          setCode("");
          setLabel("");
          setIsPrimary(false);
          onOpenChange(false);
        },
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Assign failed"),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Assign barcode</DialogTitle>
          <DialogDescription>
            Register a scanner-readable code for this variant. Codes must be
            4–64 letters, digits, dashes or underscores.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="assign-barcode-code">Code *</Label>
            <Input
              id="assign-barcode-code"
              name="code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. 4006381333931"
              className="font-mono"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="assign-barcode-symbology">Symbology</Label>
            <Select value={symbology} onValueChange={setSymbology}>
              <SelectTrigger id="assign-barcode-symbology" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SYMBOLOGIES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="assign-barcode-label">Label</Label>
            <Input
              id="assign-barcode-label"
              name="label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Optional shelf note"
            />
          </div>
          <div className="flex items-center gap-3">
            <input
              id="assign-barcode-primary"
              name="is_primary"
              type="checkbox"
              checked={isPrimary}
              onChange={(e) => setIsPrimary(e.target.checked)}
              className="h-4 w-4 rounded border-input accent-primary"
            />
            <Label htmlFor="assign-barcode-primary" className="cursor-pointer">
              Make this the primary barcode
            </Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!code.trim() || assign.isPending}>
            {assign.isPending ? <Loader2 className="animate-spin" /> : null}
            Assign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AltCodesDialog({
  open,
  onOpenChange,
  productId,
  variant,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productId: number;
  variant: ApiVariant | null;
}) {
  const updateProduct = useUpdateProduct();
  const [rows, setRows] = useState<{ code: string; kind: AltCodeKind; label: string }[]>([]);
  const [hydrated, setHydrated] = useState(false);

  // Hydrate from the current variant when the dialog opens.
  if (open && !hydrated) {
    setRows(
      (variant?.alt_codes ?? []).map((a) => ({
        code: a.code,
        kind: a.kind,
        label: a.label ?? "",
      })),
    );
    setHydrated(true);
  }
  if (!open && hydrated) setHydrated(false);

  const submit = () => {
    if (!variant) return;
    updateProduct.mutate(
      {
        id: productId,
        alt_codes: rows
          .filter((r) => r.code.trim())
          .map((r) => ({
            code: r.code.trim(),
            kind: r.kind,
            label: r.label.trim() || null,
          })),
      },
      {
        onSuccess: () => {
          toast.success("Alternative codes updated");
          onOpenChange(false);
        },
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Update failed"),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Alternative product codes</DialogTitle>
          <DialogDescription>
            Manufacturer, supplier or internal codes for this variant. Saving
            replaces the current set; codes must be globally unique.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {rows.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No codes yet — add one below.
            </p>
          )}
          {rows.map((row, index) => (
            <div key={index} className="flex items-end gap-2">
              <div className="flex-1 space-y-1">
                <Label htmlFor={`detail-alt-code-${index}`} className="text-xs">
                  Code
                </Label>
                <Input
                  id={`detail-alt-code-${index}`}
                  name={`detail_alt_code_${index}`}
                  value={row.code}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, i) =>
                        i === index ? { ...r, code: e.target.value } : r,
                      ),
                    )
                  }
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="w-32 space-y-1">
                <Label htmlFor={`detail-alt-kind-${index}`} className="text-xs">
                  Kind
                </Label>
                <Select
                  value={row.kind}
                  onValueChange={(value) =>
                    setRows((prev) =>
                      prev.map((r, i) =>
                        i === index ? { ...r, kind: value as AltCodeKind } : r,
                      ),
                    )
                  }
                >
                  <SelectTrigger id={`detail-alt-kind-${index}`} className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="manufacturer">Manufacturer</SelectItem>
                    <SelectItem value="supplier">Supplier</SelectItem>
                    <SelectItem value="internal">Internal</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1 space-y-1">
                <Label htmlFor={`detail-alt-label-${index}`} className="text-xs">
                  Label
                </Label>
                <Input
                  id={`detail-alt-label-${index}`}
                  name={`detail_alt_label_${index}`}
                  value={row.label}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, i) =>
                        i === index ? { ...r, label: e.target.value } : r,
                      ),
                    )
                  }
                  className="h-8 text-xs"
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove code"
                onClick={() =>
                  setRows((prev) => prev.filter((_, i) => i !== index))
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setRows((prev) => [
                ...prev,
                { code: "", kind: "manufacturer", label: "" },
              ])
            }
          >
            <Plus /> Add code
          </Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={updateProduct.isPending}>
            {updateProduct.isPending ? <Loader2 className="animate-spin" /> : null}
            Save codes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}