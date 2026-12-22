/**
 * Barcode Management — backed by /api/my/v1/barcodes.
 *
 * Features:
 *   - scan or type a barcode to resolve the product (scanner-friendly:
 *     the lookup input accepts keyboard-wedge input and Enter)
 *   - searchable, paginated registry of all barcode records
 *   - register a new barcode against a product (ProductSelector)
 *   - disable / enable / delete records
 */

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Barcode as BarcodeIcon,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  ScanBarcode,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/PageHeader";
import { ProductSelector } from "@/components/shared/ProductSelector";
import { StatusBadge } from "@/components/shared/StatusBadge";
import {
  useAssignBarcode,
  useBarcodes,
  useDeleteBarcode,
  useUpdateBarcode,
} from "@/hooks/useCatalog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Skeleton } from "@/components/ui/skeleton";
import { api, type ApiBarcode, type ApiProduct } from "@/lib/api";
import { formatCurrency, formatNumber } from "@/lib/format";

const SYMBOLOGIES = ["EAN13", "EAN8", "CODE128", "QR", "INTERNAL"];
const BARCODE_RE = /^\d{8,14}$/;

export default function Barcodes() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const perPage = 12;

  const [lookupCode, setLookupCode] = useState("");
  const [lookupResult, setLookupResult] = useState<Awaited<
    ReturnType<typeof api.barcodes.lookup>
  > | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  const [registerOpen, setRegisterOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<ApiProduct | null>(null);

  const listQuery = useBarcodes({
    q: query || undefined,
    page,
    per_page: perPage,
  });

  useEffect(() => {
    setPage(1);
  }, [query]);

  const runLookup = async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    setLookupBusy(true);
    setLookupError(null);
    setLookupResult(null);
    try {
      const result = await api.barcodes.lookup(trimmed);
      setLookupResult(result);
    } catch (error) {
      setLookupError(
        error instanceof Error ? error.message : `No product for code ${trimmed}`,
      );
    } finally {
      setLookupBusy(false);
    }
  };

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = listQuery.data?.total_pages ?? 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Barcode Management"
        description={
          listQuery.isPending
            ? "Loading barcode registry…"
            : `${formatNumber(total)} barcode records · EAN-13, Code 128 and QR`
        }
        actions={
          <Button onClick={() => setRegisterOpen(true)}>
            <Plus /> Register barcode
          </Button>
        }
      />

      {/* Scanner / lookup panel */}
      <div className="rounded-lg border bg-card p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="barcode-lookup">Scan or type a barcode</Label>
            <div className="relative">
              <ScanBarcode
                className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="barcode-lookup"
                name="lookup_code"
                value={lookupCode}
                onChange={(e) => setLookupCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void runLookup(lookupCode);
                  }
                }}
                placeholder="Point a scanner here and scan, or type a code and press Enter"
                className="pl-9 font-mono"
                autoComplete="off"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              USB/Bluetooth scanners work as keyboards: the code is typed
              quickly and terminated with Enter — this field accepts it
              directly. Alternative product codes resolve too.
            </p>
          </div>
          <Button
            onClick={() => void runLookup(lookupCode)}
            disabled={lookupBusy || !lookupCode.trim()}
          >
            {lookupBusy ? <Loader2 className="animate-spin" /> : <Search />}
            Look up
          </Button>
        </div>

        {lookupError && (
          <p className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
            {lookupError}
          </p>
        )}

        {lookupResult && (
          <div className="mt-3 flex flex-wrap items-center gap-4 rounded-md border border-success/30 bg-success/5 p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{lookupResult.product_name}</p>
              <p className="font-mono text-xs text-muted-foreground">
                {lookupResult.variant.sku} · {lookupResult.category.name}
                {lookupResult.brand ? ` · ${lookupResult.brand}` : ""}
              </p>
              <p className="mt-1 text-sm">
                <span className="font-bold tabular-nums">
                  {formatCurrency(lookupResult.variant.retail_price)}
                </span>{" "}
                <span className="text-muted-foreground">
                  · {formatNumber(lookupResult.variant.available)} in stock
                </span>
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge variant="info">
                {lookupResult.match_type === "barcode"
                  ? "Barcode match"
                  : "Alt-code match"}
              </Badge>
              <span className="font-mono text-xs text-muted-foreground">
                {lookupResult.matched_code}
                {lookupResult.symbology ? ` · ${lookupResult.symbology}` : ""}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate(`/products/${lookupResult.product_id}`)}
              >
                Open product
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Registry */}
      <div className="relative w-full sm:max-w-xs">
        <Search
          className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id="barcodes-search"
          name="q"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search code, product or label…"
          aria-label="Search barcodes"
          className="pl-9"
        />
      </div>

      {listQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="font-medium text-destructive">Failed to load barcodes</p>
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
      ) : items.length === 0 ? (
        <p className="py-16 text-center text-muted-foreground">
          No barcode records match “{query}”.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <ul className="divide-y">
            {items.map((barcode) => (
              <BarcodeListItem
                key={barcode.id}
                barcode={barcode}
                onOpen={() => navigate(`/products/${barcode.product_id}`)}
              />
            ))}
          </ul>
        </div>
      )}

      {total > perPage && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <p>
            Showing {(page - 1) * perPage + 1}–{Math.min(page * perPage, total)} of{" "}
            {formatNumber(total)}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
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
              onClick={() => setPage(page + 1)}
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Register flow: pick a product, then assign a code */}
      <ProductSelector
        open={registerOpen}
        onOpenChange={setRegisterOpen}
        onSelect={(product) => setSelectedProduct(product)}
        title="Register a barcode"
        description="Pick the product whose variant should receive the new barcode."
      />

      {selectedProduct && (
        <AssignDialog
          product={selectedProduct}
          onDone={() => setSelectedProduct(null)}
        />
      )}
    </div>
  );
}

function BarcodeListItem({
  barcode,
  onOpen,
}: {
  barcode: ApiBarcode;
  onOpen: () => void;
}) {
  const updateBarcode = useUpdateBarcode();
  const deleteBarcode = useDeleteBarcode();
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  const remove = () => {
    deleteBarcode.mutate(barcode.id, {
      onSuccess: () => toast.success("Barcode deleted"),
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Delete failed"),
    });
  };

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <BarcodeIcon
        className="h-5 w-5 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-sm font-medium">{barcode.code}</p>
        <p className="truncate text-xs text-muted-foreground">
          {barcode.product_name} · {barcode.sku}
        </p>
      </div>
      <Badge variant="muted" className="hidden sm:inline-flex">
        {barcode.symbology}
      </Badge>
      {barcode.is_primary && <Badge variant="info">Primary</Badge>}
      <StatusBadge status={barcode.status} />
      <span className="ml-auto flex items-center gap-1">
        <Button variant="ghost" size="sm" onClick={onOpen}>
          Open
        </Button>
        <Button variant="ghost" size="sm" onClick={toggleStatus}>
          {barcode.status === "active" ? "Disable" : "Enable"}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Delete barcode ${barcode.code}`}
          onClick={() => setConfirmDelete(true)}
        >
          <Trash2 />
        </Button>
      </span>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete barcode {barcode.code}?</DialogTitle>
            <DialogDescription>
              The code will stop resolving in scanner lookups. The product and
              its other codes are unaffected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleteBarcode.isPending}
              onClick={remove}
            >
              {deleteBarcode.isPending ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Trash2 />
              )}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

function AssignDialog({
  product,
  onDone,
}: {
  product: ApiProduct;
  onDone: () => void;
}) {
  const assign = useAssignBarcode();
  const [code, setCode] = useState("");
  const [symbology, setSymbology] = useState("EAN13");
  const [label, setLabel] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);

  const variantId = product.variant?.id;

  const submit = () => {
    if (!variantId) {
      toast.error("This product has no stockable variant");
      return;
    }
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
          toast.success("Barcode registered");
          onDone();
        },
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Assign failed"),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onDone()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Register barcode — {product.name}</DialogTitle>
          <DialogDescription>
            Variant {product.variant?.sku ?? "—"} ·{" "}
            {formatCurrency(product.variant?.retail_price ?? 0)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="register-barcode-code">Code *</Label>
            <Input
              id="register-barcode-code"
              name="code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. 4006381333931"
              className="font-mono"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="register-barcode-symbology">Symbology</Label>
            <Select value={symbology} onValueChange={setSymbology}>
              <SelectTrigger id="register-barcode-symbology" className="w-full">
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
            <Label htmlFor="register-barcode-label">Label</Label>
            <Input
              id="register-barcode-label"
              name="label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Optional shelf note"
            />
          </div>
          <div className="flex items-center gap-3">
            <input
              id="register-barcode-primary"
              name="is_primary"
              type="checkbox"
              checked={isPrimary}
              onChange={(e) => setIsPrimary(e.target.checked)}
              className="h-4 w-4 rounded border-input accent-primary"
            />
            <Label htmlFor="register-barcode-primary" className="cursor-pointer">
              Make this the primary barcode
            </Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!code.trim() || assign.isPending}>
            {assign.isPending ? <Loader2 className="animate-spin" /> : null}
            Register
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}