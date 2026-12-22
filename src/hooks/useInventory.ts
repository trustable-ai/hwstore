/**
 * React Query hooks for the TrueERP inventory APIs (src/lib/api.ts).
 *
 * Stock levels are ALWAYS read from the backend (v1/inventory) and the
 * movement history from the append-only ledger (v1/stock-movements). Every
 * stock operation mutation invalidates the keys it can affect — including the
 * product catalog — so screens refresh automatically after entries, exits,
 * adjustments and transfers. Sales create their own movements server-side;
 * useCreateSale (useSales.ts) invalidates the same keys.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import {
  api,
  type InventoryListParams,
  type InventoryOperationInput,
  type InventoryPage,
  type MovementListParams,
  type Page,
  type ApiInventoryOperationResult,
  type ApiStockMovement,
} from "@/lib/api";

export const INVENTORY_KEYS = {
  all: ["inventory"] as const,
  levels: (params?: InventoryListParams) =>
    ["inventory", "levels", params ?? {}] as const,
  movements: ["stock-movements"] as const,
  movementList: (params?: MovementListParams) =>
    ["stock-movements", params ?? {}] as const,
};

/** Current stock levels (paginated) with low-stock summary + warehouse registry. */
export function useInventoryLevels(params?: InventoryListParams) {
  return useQuery({
    queryKey: INVENTORY_KEYS.levels(params),
    queryFn: () => api.inventory.list(params),
  });
}

/**
 * Lightweight global alert counters (low-stock / out-of-stock) used by the
 * sidebar badge. Fetches a single row; the summary is unfiltered anyway.
 */
export function useInventorySummary() {
  return useQuery({
    queryKey: [...INVENTORY_KEYS.all, "summary"],
    queryFn: () => api.inventory.list({ per_page: 1 }),
    select: (data: InventoryPage) => data.summary,
    staleTime: 60 * 1000,
  });
}

/**
 * Per-warehouse stock levels + cross-warehouse availability totals for one
 * variant. Used by the product detail stock-history panel.
 */
export function useVariantInventory(variantId: number | undefined) {
  return useQuery({
    queryKey: [...INVENTORY_KEYS.all, "variant", variantId ?? -1],
    queryFn: () => api.inventory.list({ variant_id: variantId as number, per_page: 100 }),
    enabled: variantId !== undefined && variantId > 0,
  });
}

/** Append-only movement history (paginated, server-filtered). */
export function useStockMovements(params?: MovementListParams) {
  return useQuery({
    queryKey: INVENTORY_KEYS.movementList(params),
    queryFn: () => api.movements.list(params),
  });
}

/** Recent movements for one product (product detail stock-history panel). */
export function useProductMovements(productId: number | undefined, perPage = 8) {
  return useQuery({
    queryKey: [...INVENTORY_KEYS.movements, "product", productId ?? -1, perPage],
    queryFn: () =>
      api.movements.list({ product_id: productId as number, per_page: perPage }),
    enabled: productId !== undefined && productId > 0,
  });
}

/**
 * Stock operation mutation (entry / exit / adjustment / transfer).
 * Invalidates stock levels, the movement ledger and the product catalog so
 * every screen that shows availability refreshes after the operation.
 */
export function useStockOperation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: InventoryOperationInput) => api.inventory.operate(data),
    onSuccess: (result: ApiInventoryOperationResult) => {
      queryClient.invalidateQueries({ queryKey: INVENTORY_KEYS.all });
      queryClient.invalidateQueries({ queryKey: INVENTORY_KEYS.movements });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["barcode-lookup"] });
      return result;
    },
  });
}

export type { InventoryListParams, MovementListParams, Page, ApiStockMovement };