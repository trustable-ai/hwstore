/**
 * React Query hooks for the TrueERP customer & supplier APIs
 * (v1/customers, v1/suppliers in src/lib/api.ts).
 *
 * Every mutation invalidates the query keys it can affect so list screens
 * and detail pages refresh automatically after create/update/archive.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  api,
  type CustomerInput,
  type CustomerListParams,
  type Page,
  type ApiCustomer,
  type ApiCustomerDetail,
  type ApiSupplier,
  type ApiSupplierDetail,
  type SupplierInput,
  type SupplierListParams,
} from "@/lib/api";

const KEYS = {
  customers: ["customers"] as const,
  customer: (id: number) => ["customers", "detail", id] as const,
  suppliers: ["suppliers"] as const,
  supplier: (id: number) => ["suppliers", "detail", id] as const,
};

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function useCustomers(params?: CustomerListParams) {
  return useQuery({
    queryKey: [...KEYS.customers, params ?? {}],
    queryFn: () => api.customers.list(params),
  });
}

export function useCustomer(id: number | undefined) {
  return useQuery({
    queryKey: KEYS.customer(id ?? -1),
    queryFn: () => api.customers.get(id as number),
    enabled: id !== undefined && id > 0,
  });
}

export function useSuppliers(params?: SupplierListParams) {
  return useQuery({
    queryKey: [...KEYS.suppliers, params ?? {}],
    queryFn: () => api.suppliers.list(params),
  });
}

export function useSupplier(id: number | undefined) {
  return useQuery({
    queryKey: KEYS.supplier(id ?? -1),
    queryFn: () => api.suppliers.get(id as number),
    enabled: id !== undefined && id > 0,
  });
}

/**
 * Lightweight active-customer list for quick selection during a sale (POS).
 * Fetches up to 100 active customers, cached for a few minutes.
 */
export function useCustomerOptions() {
  return useQuery({
    queryKey: [...KEYS.customers, "options"],
    queryFn: () =>
      api.customers.list({ is_active: true, per_page: 100, sort: "name" }),
    staleTime: 2 * 60 * 1000,
  });
}

// ---------------------------------------------------------------------------
// Customer mutations
// ---------------------------------------------------------------------------

function useCustomerInvalidator() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: KEYS.customers });
  };
}

export function useCreateCustomer() {
  const invalidate = useCustomerInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CustomerInput) => api.customers.create(data),
    onSuccess: (result: { id: number; code: string }) => {
      invalidate();
      // Prime the detail cache so an immediately-following detail view is fresh.
      qc.invalidateQueries({ queryKey: KEYS.customer(result.id) });
    },
  });
}

export function useUpdateCustomer() {
  const invalidate = useCustomerInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      data: Partial<CustomerInput> & { id: number; restore?: boolean },
    ) => api.customers.update(data),
    onSuccess: (result: { id: number }) => {
      invalidate();
      qc.invalidateQueries({ queryKey: KEYS.customer(result.id) });
    },
  });
}

export function useArchiveCustomer() {
  const invalidate = useCustomerInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.customers.archive(id),
    onSuccess: (_result: { archived: boolean; id: number }, id: number) => {
      invalidate();
      qc.invalidateQueries({ queryKey: KEYS.customer(id) });
    },
  });
}

// ---------------------------------------------------------------------------
// Supplier mutations
// ---------------------------------------------------------------------------

function useSupplierInvalidator() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: KEYS.suppliers });
  };
}

export function useCreateSupplier() {
  const invalidate = useSupplierInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: SupplierInput) => api.suppliers.create(data),
    onSuccess: (result: { id: number; code: string }) => {
      invalidate();
      qc.invalidateQueries({ queryKey: KEYS.supplier(result.id) });
    },
  });
}

export function useUpdateSupplier() {
  const invalidate = useSupplierInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      data: Partial<SupplierInput> & { id: number; restore?: boolean },
    ) => api.suppliers.update(data),
    onSuccess: (result: { id: number }) => {
      invalidate();
      qc.invalidateQueries({ queryKey: KEYS.supplier(result.id) });
    },
  });
}

export function useArchiveSupplier() {
  const invalidate = useSupplierInvalidator();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.suppliers.archive(id),
    onSuccess: (_result: { archived: boolean; id: number }, id: number) => {
      invalidate();
      qc.invalidateQueries({ queryKey: KEYS.supplier(id) });
    },
  });
}

export type {
  ApiCustomer,
  ApiCustomerDetail,
  ApiSupplier,
  ApiSupplierDetail,
  CustomerListParams,
  Page,
  SupplierListParams,
};