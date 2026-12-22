/**
 * ProductSelector — fast product picker dialog.
 *
 * Used wherever a product must be chosen (barcode assignment, quick add).
 * Features:
 *   - debounced server-side search over name / SKU / barcode / description
 *   - barcode-scanner support: typing (or scanning) a code and pressing
 *     Enter resolves it through the barcode lookup API and selects the
 *     product directly, even when it is not in the current result page
 *   - keyboard navigation, loading / empty / error states
 */

import { useEffect, useMemo, useState } from "react";
import { Loader2, ScanBarcode, Search } from "lucide-react";

import { ProductRow } from "@/components/shared/ProductCard";
import { useBarcodeLookup, useProducts } from "@/hooks/useCatalog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ApiProduct } from "@/lib/api";
import { api } from "@/lib/api";

const BARCODE_RE = /^\d{8,14}$/;

function useDebounced(value: string, delay = 250): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

interface ProductSelectorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (product: ApiProduct) => void;
  title?: string;
  description?: string;
}

export function ProductSelector({
  open,
  onOpenChange,
  onSelect,
  title = "Select a product",
  description = "Search by name, SKU or barcode — or scan a barcode.",
}: ProductSelectorProps) {
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query.trim());

  // Reset the query whenever the dialog re-opens.
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const listParams = useMemo(
    () => ({ q: debounced || undefined, per_page: 20 }),
    [debounced],
  );
  const listQuery = useProducts(listParams);

  // When the typed query looks like a barcode, resolve it via the lookup API.
  const looksLikeBarcode = BARCODE_RE.test(query.trim());
  const lookupQuery = useBarcodeLookup(
    looksLikeBarcode ? query.trim() : undefined,
    open && looksLikeBarcode,
  );

  const handleSelect = (product: ApiProduct) => {
    onSelect(product);
    onOpenChange(false);
  };

  const handleEnter = () => {
    const code = query.trim();
    if (BARCODE_RE.test(code) && lookupQuery.data) {
      // The lookup result carries product_id; fetch the full list item so
      // callers receive the standard ApiProduct shape.
      const direct = listQuery.data?.items.find(
        (p) => p.id === lookupQuery.data.product_id,
      );
      if (direct) {
        handleSelect(direct);
        return;
      }
      // Not on the current page — refetch by barcode through the list endpoint.
      void api.products.list({ barcode: code, per_page: 1 }).then((page) => {
        const found = page.items[0];
        if (found) handleSelect(found);
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="product-selector-search"
            name="product-selector-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleEnter();
              }
            }}
            placeholder="Scan barcode or type to search…"
            className="pl-9"
            autoFocus
            autoComplete="off"
          />
          <ScanBarcode
            className="absolute right-3 top-1/2 h-4 w-4 text-muted-foreground"
            aria-hidden="true"
          />
        </div>

        <div className="scrollbar-thin max-h-80 min-h-[12rem] overflow-y-auto">
          {looksLikeBarcode && lookupQuery.isPending && (
            <p className="flex items-center gap-2 px-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Looking up barcode {query.trim()}…
            </p>
          )}
          {looksLikeBarcode && lookupQuery.isError && (
            <p className="px-2 py-6 text-sm text-destructive">
              {lookupQuery.error instanceof Error
                ? lookupQuery.error.message
                : "Barcode not found."}
            </p>
          )}
          {listQuery.isPending ? (
            <div className="space-y-2 p-2">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          ) : listQuery.isError ? (
            <p className="px-2 py-6 text-sm text-destructive">
              {listQuery.error instanceof Error
                ? listQuery.error.message
                : "Failed to load products."}
            </p>
          ) : (listQuery.data?.items.length ?? 0) === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              No products match “{query}”.
            </p>
          ) : (
            <ul className="divide-y">
              {listQuery.data?.items.map((product) => (
                <li key={product.id}>
                  <ProductRow
                    product={product}
                    onClick={handleSelect}
                    trailing={
                      product.variant?.is_package ? (
                        <span className="shrink-0 rounded bg-info/10 px-1.5 py-0.5 text-[10px] font-semibold text-info">
                          pack ×{product.variant.pack_qty}
                        </span>
                      ) : undefined
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}