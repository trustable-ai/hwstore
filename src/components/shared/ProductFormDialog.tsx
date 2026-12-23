/**
 * ProductFormDialog — create/edit a product with its first variant.
 *
 * Covers the full Step-8 surface: category, brand, unit of measure, VAT
 * rate, cost/retail/minimum prices, packaging (is_package + pack_qty),
 * reorder point, shelf location, opening stock (create only), primary
 * barcode and alternative product codes (manufacturer / supplier / internal).
 *
 * Client-side validation mirrors the server rules so mistakes surface
 * before the request; the server remains authoritative.
 */

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  useBrands,
  useCategories,
  useCreateProduct,
  useUnits,
  useUpdateProduct,
} from "@/hooks/useCatalog";
import { SpriteImagePicker } from "@/components/shared/SpriteImagePicker";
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
import {
  type AltCodeKind,
  type ApiProductDetail,
  type ProductInput,
} from "@/lib/api";

interface AltCodeRow {
  code: string;
  kind: AltCodeKind;
  label: string;
}

interface ProductFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When provided the dialog edits this product instead of creating. */
  product?: ApiProductDetail | null;
  onSaved?: (detail: ApiProductDetail) => void;
}

const EMPTY_FORM = {
  name: "",
  description: "",
  category_id: "",
  brand_id: "",
  tax_rate: "22",
  sku: "",
  uom_id: "",
  cost_price: "",
  retail_price: "",
  min_price: "",
  is_package: false,
  pack_qty: "1",
  reorder_point: "",
  shelf_location: "",
  stock: "",
  barcode: "",
  image_url: "",
};

type FormState = typeof EMPTY_FORM;

export function ProductFormDialog({
  open,
  onOpenChange,
  product,
  onSaved,
}: ProductFormDialogProps) {
  const editing = !!product;
  const categories = useCategories();
  const brands = useBrands();
  const units = useUnits();
  const createProduct = useCreateProduct();
  const updateProduct = useUpdateProduct();

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [altCodes, setAltCodes] = useState<AltCodeRow[]>([]);

  // Hydrate the form when editing / reset when creating.
  useEffect(() => {
    if (!open) return;
    if (product) {
      const v = product.variants[0];
      setForm({
        name: product.name,
        description: product.description ?? "",
        category_id: String(product.category.id),
        brand_id: product.brand ? String(product.brand.id) : "",
        tax_rate: String(product.tax_rate ?? 22),
        sku: v?.sku ?? "",
        uom_id: v?.uom ? String(units.data?.items.find((u) => u.code === v.uom.code)?.id ?? "") : "",
        cost_price: v ? String(v.cost_price) : "",
        retail_price: v ? String(v.retail_price) : "",
        min_price: v?.min_price != null ? String(v.min_price) : "",
        is_package: v?.is_package ?? false,
        pack_qty: String(v?.pack_qty ?? 1),
        reorder_point: v ? String(v.reorder_point) : "",
        shelf_location: v?.shelf_location ?? "",
        stock: "",
        barcode: v?.barcodes?.find((b) => b.is_primary)?.code ?? "",
        image_url: product.images?.find((i) => i.is_primary)?.url ?? "",
      });
      setAltCodes(
        (v?.alt_codes ?? []).map((a) => ({
          code: a.code,
          kind: a.kind,
          label: a.label ?? "",
        })),
      );
    } else {
      setForm(EMPTY_FORM);
      setAltCodes([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, product]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const num = (value: string): number | undefined => {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const clientError = useMemo(() => {
    if (!form.name.trim()) return "Name is required.";
    if (!form.category_id) return "Category is required.";
    if (!editing && !form.retail_price.trim()) return "Retail price is required.";
    const retail = num(form.retail_price);
    const min = num(form.min_price);
    if (retail != null && min != null && retail < min)
      return "Retail price must be >= minimum price.";
    if (form.is_package && (num(form.pack_qty) ?? 1) < 1)
      return "Pack quantity must be at least 1.";
    const tax = num(form.tax_rate);
    if (tax != null && (tax < 0 || tax > 100))
      return "VAT rate must be between 0 and 100.";
    for (const alt of altCodes) {
      if (!alt.code.trim()) return "Alternative codes need a code value.";
    }
    return null;
  }, [form, altCodes, editing]);

  const submit = () => {
    if (clientError) {
      toast.error(clientError);
      return;
    }
    const payload: ProductInput = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      category_id: Number(form.category_id),
      brand_id: form.brand_id ? Number(form.brand_id) : null,
      tax_rate: num(form.tax_rate) ?? 22,
      sku: form.sku.trim() || undefined,
      uom_id: form.uom_id ? Number(form.uom_id) : undefined,
      cost_price: num(form.cost_price),
      retail_price: num(form.retail_price),
      min_price: num(form.min_price) ?? null,
      is_package: form.is_package,
      pack_qty: num(form.pack_qty) ?? 1,
      reorder_point: num(form.reorder_point),
      shelf_location: form.shelf_location.trim() || null,
      image_url: form.image_url.trim() || null,
      alt_codes: altCodes
        .filter((a) => a.code.trim())
        .map((a) => ({
          code: a.code.trim(),
          kind: a.kind,
          label: a.label.trim() || null,
        })),
    };

    if (editing && product) {
      // Stock and barcode lifecycle are managed elsewhere; barcode can still
      // replace the primary code when provided.
      if (form.barcode.trim()) payload.barcode = form.barcode.trim();
      updateProduct.mutate(
        { id: product.id, ...payload },
        {
          onSuccess: (detail) => {
            toast.success("Product updated");
            onOpenChange(false);
            onSaved?.(detail);
          },
          onError: (error) =>
            toast.error(error instanceof Error ? error.message : "Update failed"),
        },
      );
    } else {
      if (form.stock.trim()) payload.stock = num(form.stock);
      if (form.barcode.trim()) payload.barcode = form.barcode.trim();
      createProduct.mutate(payload, {
        onSuccess: (detail) => {
          toast.success("Product created");
          onOpenChange(false);
          onSaved?.(detail);
        },
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Create failed"),
      });
    }
  };

  const busy = createProduct.isPending || updateProduct.isPending;
  const categoriesLoading = categories.isPending;
  const unitsLoading = units.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit product" : "New product"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Update catalog, pricing, packaging and code data. Stock levels are managed through inventory movements."
              : "Create a product with its first stockable variant. Prices, VAT and packaging apply to that variant."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="product-name">Name *</Label>
            <Input
              id="product-name"
              name="name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="e.g. Cordless drill 18V"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="product-description">Description</Label>
            <Input
              id="product-description"
              name="description"
              value={form.description}
              onChange={(e) => set("description", e.target.value)}
              placeholder="Short shelf description"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-category">Category *</Label>
            <Select
              value={form.category_id}
              onValueChange={(value) => set("category_id", value)}
            >
              <SelectTrigger id="product-category" className="w-full">
                <SelectValue
                  placeholder={categoriesLoading ? "Loading…" : "Select category"}
                />
              </SelectTrigger>
              <SelectContent>
                {categories.data?.items.map((category) => (
                  <SelectItem key={category.id} value={String(category.id)}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-brand">Brand</Label>
            <Select
              value={form.brand_id || "none"}
              onValueChange={(value) =>
                set("brand_id", value === "none" ? "" : value)
              }
            >
              <SelectTrigger id="product-brand" className="w-full">
                <SelectValue placeholder="No brand" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No brand</SelectItem>
                {brands.data?.items.map((brand) => (
                  <SelectItem key={brand.id} value={String(brand.id)}>
                    {brand.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-sku">SKU</Label>
            <Input
              id="product-sku"
              name="sku"
              value={form.sku}
              onChange={(e) => set("sku", e.target.value)}
              placeholder="e.g. PT-BOS-DR18"
              className="font-mono"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-uom">Unit of measure</Label>
            <Select
              value={form.uom_id}
              onValueChange={(value) => set("uom_id", value)}
            >
              <SelectTrigger id="product-uom" className="w-full">
                <SelectValue
                  placeholder={unitsLoading ? "Loading…" : "Piece"}
                />
              </SelectTrigger>
              <SelectContent>
                {units.data?.items.map((unit) => (
                  <SelectItem key={unit.id} value={String(unit.id)}>
                    {unit.name} ({unit.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-tax">VAT rate (%)</Label>
            <Input
              id="product-tax"
              name="tax_rate"
              type="number"
              min={0}
              max={100}
              step="0.5"
              value={form.tax_rate}
              onChange={(e) => set("tax_rate", e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-cost">Purchase cost</Label>
            <Input
              id="product-cost"
              name="cost_price"
              type="number"
              min={0}
              step="0.01"
              value={form.cost_price}
              onChange={(e) => set("cost_price", e.target.value)}
              placeholder="0.00"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-retail">Retail price *</Label>
            <Input
              id="product-retail"
              name="retail_price"
              type="number"
              min={0}
              step="0.01"
              value={form.retail_price}
              onChange={(e) => set("retail_price", e.target.value)}
              placeholder="0.00"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-min">Minimum price</Label>
            <Input
              id="product-min"
              name="min_price"
              type="number"
              min={0}
              step="0.01"
              value={form.min_price}
              onChange={(e) => set("min_price", e.target.value)}
              placeholder="No floor"
            />
            <p className="text-xs text-muted-foreground">
              Lowest allowed selling price; retail must stay above it.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-reorder">Reorder point</Label>
            <Input
              id="product-reorder"
              name="reorder_point"
              type="number"
              min={0}
              step="1"
              value={form.reorder_point}
              onChange={(e) => set("reorder_point", e.target.value)}
              placeholder="0"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="product-shelf">Shelf location</Label>
            <Input
              id="product-shelf"
              name="shelf_location"
              value={form.shelf_location}
              onChange={(e) => set("shelf_location", e.target.value)}
              placeholder="e.g. A3-12"
              className="font-mono"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <div className="flex items-center gap-3">
              <input
                id="product-is-package"
                name="is_package"
                type="checkbox"
                checked={form.is_package}
                onChange={(e) => set("is_package", e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              <Label htmlFor="product-is-package" className="cursor-pointer">
                Sold as a predefined package
              </Label>
            </div>
            {form.is_package && (
              <div className="mt-2 max-w-[12rem] space-y-1.5">
                <Label htmlFor="product-pack-qty">Units per package</Label>
                <Input
                  id="product-pack-qty"
                  name="pack_qty"
                  type="number"
                  min={1}
                  step={1}
                  value={form.pack_qty}
                  onChange={(e) => set("pack_qty", e.target.value)}
                />
              </div>
            )}
          </div>

          {!editing && (
            <div className="space-y-1.5">
              <Label htmlFor="product-stock">Opening stock</Label>
              <Input
                id="product-stock"
                name="stock"
                type="number"
                min={0}
                step="0.001"
                value={form.stock}
                onChange={(e) => set("stock", e.target.value)}
                placeholder="0"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="product-barcode">
              {editing ? "Primary barcode (replaces)" : "Primary barcode"}
            </Label>
            <Input
              id="product-barcode"
              name="barcode"
              value={form.barcode}
              onChange={(e) => set("barcode", e.target.value)}
              placeholder="e.g. 4002395123041"
              className="font-mono"
            />
          </div>

          <div className="space-y-2 sm:col-span-2">
            <Label>Product photo</Label>
            <SpriteImagePicker
              value={form.image_url}
              onChange={(url) => set("image_url", url)}
            />
            <div className="space-y-1.5">
              <Label htmlFor="product-image">Image URL</Label>
              <Input
                id="product-image"
                name="image_url"
                value={form.image_url}
                onChange={(e) => set("image_url", e.target.value)}
                placeholder="/products/example.png or https://…"
              />
              <p className="text-xs text-muted-foreground">
                Pick one of the supplied tool photos above, or paste a custom
                image URL.
              </p>
            </div>
          </div>

          {/* Alternative product codes */}
          <div className="space-y-2 sm:col-span-2">
            <div className="flex items-center justify-between">
              <Label>Alternative product codes</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setAltCodes((prev) => [
                    ...prev,
                    { code: "", kind: "manufacturer", label: "" },
                  ])
                }
              >
                <Plus /> Add code
              </Button>
            </div>
            {altCodes.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Manufacturer, supplier or internal codes that also resolve in
                barcode lookups.
              </p>
            )}
            {altCodes.map((alt, index) => (
              <div key={index} className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <Label htmlFor={`alt-code-${index}`} className="text-xs">
                    Code
                  </Label>
                  <Input
                    id={`alt-code-${index}`}
                    name={`alt_code_${index}`}
                    value={alt.code}
                    onChange={(e) =>
                      setAltCodes((prev) =>
                        prev.map((row, i) =>
                          i === index ? { ...row, code: e.target.value } : row,
                        ),
                      )
                    }
                    className="h-8 font-mono text-xs"
                  />
                </div>
                <div className="w-32 space-y-1">
                  <Label htmlFor={`alt-kind-${index}`} className="text-xs">
                    Kind
                  </Label>
                  <Select
                    value={alt.kind}
                    onValueChange={(value) =>
                      setAltCodes((prev) =>
                        prev.map((row, i) =>
                          i === index
                            ? { ...row, kind: value as AltCodeKind }
                            : row,
                        ),
                      )
                    }
                  >
                    <SelectTrigger
                      id={`alt-kind-${index}`}
                      className="h-8 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="manufacturer">
                        Manufacturer
                      </SelectItem>
                      <SelectItem value="supplier">Supplier</SelectItem>
                      <SelectItem value="internal">Internal</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex-1 space-y-1">
                  <Label htmlFor={`alt-label-${index}`} className="text-xs">
                    Label
                  </Label>
                  <Input
                    id={`alt-label-${index}`}
                    name={`alt_label_${index}`}
                    value={alt.label}
                    onChange={(e) =>
                      setAltCodes((prev) =>
                        prev.map((row, i) =>
                          i === index ? { ...row, label: e.target.value } : row,
                        ),
                      )
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove alternative code"
                  onClick={() =>
                    setAltCodes((prev) => prev.filter((_, i) => i !== index))
                  }
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        </div>

        {clientError && (
          <p className="text-sm text-destructive" role="alert">
            {clientError}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || !!clientError}>
            {busy ? "Saving…" : editing ? "Save changes" : "Create product"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}