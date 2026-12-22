/**
 * React Query hooks for the TrueERP catalog APIs (src/lib/api.ts).
 *
 * Every mutation invalidates the query keys it can affect so list screens
 * refresh automatically after create/update/archive operations.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryOptions,
} from "@tanstack/react-query";

import {
  api,
  type ApiBrand,
  type ApiCategory,
  type ApiDiscountRule,
  type ApiProduct,
  type ApiProductDetail,
  type ApiUnit,
  type BarcodeLookupResult,
  type Page,
  type ProductInput,
  type ProductListParams,
} from "@/lib/api";

const KEYS = {
  products: ["products"] as const,
  product: (id: number) => ["products", "detail", id] as const,
  categories: ["categories"] as const,
  brands: ["brands"] as const,
  units: ["units"] as const,
  barcodes: ["barcodes"] as const,
  discounts: ["discounts"] as const,
};

export function useCategories() {
  return useQuery({
    queryKey: KEYS.categories,
    queryFn: () => api.categories.list(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useBrands(params?: { include_inactive?: boolean }) {
  return useQuery({
    queryKey: [...KEYS.brands, params ?? {}],
    queryFn: () => api.brands.list(params),
    staleTime: 5 * 60 * 1000,
  });
}

export function useUnits() {
  return useQuery({
    queryKey: KEYS.units,
    queryFn: () => api.units.list(),
    staleTime: 10 * 60 * 1000,
  });
}

export function useProducts(params?: ProductListParams) {
  return useQuery({
    queryKey: [...KEYS.products, params ?? {}],
    queryFn: () => api.products.list(params),
  });
}

export function useProduct(id: number | undefined) {
  return useQuery({
    queryKey: KEYS.product(id ?? -1),
    queryFn: () => api.products.get(id as number),
    enabled: id !== undefined && id > 0,
  });
}

export function useBarcodeLookup(code: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["barcode-lookup", code],
    queryFn: () => api.barcodes.lookup(code as string),
    enabled: enabled && !!code && code.trim().length > 0,
    retry: false,
  });
}

export function useBarcodes(params?: {
  q?: string;
  product_id?: number;
  include_disabled?: boolean;
  page?: number;
  per_page?: number;
}) {
  return useQuery({
    queryKey: [...KEYS.barcodes, params ?? {}],
    queryFn: () => api.barcodes.list(params),
  });
}

export function useDiscounts(params?: { include_inactive?: boolean }) {
  return useQuery({
    queryKey: [...KEYS.discounts, params ?? {}],
    queryFn: () => api.discounts.list(params),
  });
}

/** Shared invalidation for anything product-shaped. */
function useProductInvalidator() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: KEYS.products });
    qc.invalidateQueries({ queryKey: KEYS.barcodes });
    qc.invalidateQueries({ queryKey: ["barcode-lookup"] });
  };
}

export function useCreateProduct() {
  const invalidate = useProductInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: ProductInput) => api.products.create(data),
    onSuccess: (detail: ApiProductDetail) => {
      invalidate();
      qc.setQueryData(KEYS.product(detail.id), detail);
    },
  });
}

export function useUpdateProduct() {
  const invalidate = useProductInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      data: Partial<ProductInput> & { id: number; restore?: boolean },
    ) => api.products.update(data),
    onSuccess: (detail: ApiProductDetail) => {
      invalidate();
      qc.setQueryData(KEYS.product(detail.id), detail);
    },
  });
}

export function useArchiveProduct() {
  const invalidate = useProductInvalidator();
  return useMutation({
    mutationFn: (id: number) => api.products.archive(id),
    onSuccess: invalidate,
  });
}

export function useCreateBrand() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; country?: string; website?: string }) =>
      api.brands.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEYS.brands });
      qc.invalidateQueries({ queryKey: KEYS.products });
    },
  });
}

export function useUpdateBrand() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      id: number;
      name?: string;
      country?: string | null;
      website?: string | null;
      is_active?: boolean;
    }) => api.brands.update(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEYS.brands });
      qc.invalidateQueries({ queryKey: KEYS.products });
    },
  });
}

export function useArchiveBrand() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.brands.archive(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEYS.brands });
      qc.invalidateQueries({ queryKey: KEYS.products });
    },
  });
}

export function useAssignBarcode() {
  const invalidate = useProductInvalidator();
  return useMutation({
    mutationFn: (data: {
      variant_id: number;
      code: string;
      symbology?: string;
      is_primary?: boolean;
      label?: string;
    }) => api.barcodes.assign(data),
    onSuccess: invalidate,
  });
}

export function useUpdateBarcode() {
  const invalidate = useProductInvalidator();
  return useMutation({
    mutationFn: (data: {
      id: number;
      label?: string | null;
      status?: string;
      is_primary?: boolean;
    }) => api.barcodes.update(data),
    onSuccess: invalidate,
  });
}

export function useDeleteBarcode() {
  const invalidate = useProductInvalidator();
  return useMutation({
    mutationFn: (id: number) => api.barcodes.remove(id),
    onSuccess: invalidate,
  });
}

export function useCreateDiscount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      name: string;
      kind: "percent" | "fixed";
      amount: number;
      description?: string;
      min_qty?: number;
      category_id?: number | null;
      brand_id?: number | null;
    }) => api.discounts.create(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS.discounts }),
  });
}

export function useUpdateDiscount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      id: number;
      name?: string;
      kind?: "percent" | "fixed";
      amount?: number;
      description?: string | null;
      min_qty?: number;
      category_id?: number | null;
      brand_id?: number | null;
      is_active?: boolean;
    }) => api.discounts.update(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS.discounts }),
  });
}

export function useDeleteDiscount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.discounts.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS.discounts }),
  });
}

export type {
  ApiBrand,
  ApiCategory,
  ApiDiscountRule,
  ApiProduct,
  ApiProductDetail,
  ApiUnit,
  BarcodeLookupResult,
  Page,
  ProductListParams,
};

export type QueryOptions<T> = UseQueryOptions<T>;