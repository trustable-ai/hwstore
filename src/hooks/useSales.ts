/**
 * React Query hooks for the sales APIs (v1/sales, v1/payment-methods in
 * src/lib/api.ts).
 *
 * A completed sale changes stock levels and (for on-account payments)
 * customer balances, so the create mutation invalidates every query key it
 * can affect.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  api,
  type ApiSale,
  type SaleInput,
} from "@/lib/api";

const KEYS = {
  sales: ["sales"] as const,
  sale: (id: number) => ["sales", "detail", id] as const,
  paymentMethods: ["payment-methods"] as const,
};

/** Configurable tender registry for the POS (cash, card, transfer, ...). */
export function usePaymentMethods() {
  return useQuery({
    queryKey: KEYS.paymentMethods,
    queryFn: () => api.paymentMethods.list(),
    staleTime: 10 * 60 * 1000,
  });
}

export function useCreateSale() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: SaleInput) => api.sales.create(data),
    onSuccess: (sale: ApiSale) => {
      qc.invalidateQueries({ queryKey: KEYS.sales });
      // Stock levels changed on every product card / inventory screen.
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["barcode-lookup"] });
      // The sale appended inventory movements server-side: refresh the stock
      // levels and the append-only movement ledger automatically.
      qc.invalidateQueries({ queryKey: ["inventory"] });
      qc.invalidateQueries({ queryKey: ["stock-movements"] });
      // On-account payments move the customer balance.
      qc.invalidateQueries({ queryKey: ["customers"] });
      qc.setQueryData(KEYS.sale(sale.id), sale);
    },
  });
}

export type { ApiSale, SaleInput };