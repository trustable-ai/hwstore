/**
 * Suppliers — server-backed supplier management.
 *
 * List, search, filter and paginate through PostgreSQL via /api/my/v1/suppliers.
 * Supports status filters, server-side search (name / code / email / phone /
 * VAT), sorting, pagination, creation, inline editing and archiving. All data
 * comes from the live backend; no mock supplier data.
 */

import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Archive, ArrowDownAZ, ArrowUpAZ, Pencil, Plus, Search } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { PaginationFooter } from "@/components/shared/PaginationFooter";
import { PartnerFormDialog } from "@/components/shared/PartnerFormDialog";
import { useArchiveSupplier, useSuppliers } from "@/hooks/usePartners";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { ApiSupplier, SupplierListParams } from "@/lib/api";
import { formatCurrency, formatNumber, initials } from "@/lib/format";

const PAGE_SIZES = [10, 25, 50];

function useDebounced(value: string, delay = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function SupplierStatusBadge({ supplier }: { supplier: ApiSupplier }) {
  if (supplier.is_archived)
    return <Badge variant="muted">Archived</Badge>;
  if (!supplier.is_active)
    return <Badge variant="muted">Inactive</Badge>;
  return <Badge variant="success">Active</Badge>;
}

export default function Suppliers() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const debouncedQuery = useDebounced(query);
  const [status, setStatus] = useState(searchParams.get("status") ?? "all");
  const [includeArchived, setIncludeArchived] = useState(
    searchParams.get("archived") === "1",
  );
  const [sort, setSort] = useState<SupplierListParams["sort"]>("name");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ApiSupplier | null>(null);

  const archiveSupplier = useArchiveSupplier();

  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery) next.set("q", debouncedQuery);
    if (status !== "all") next.set("status", status);
    if (includeArchived) next.set("archived", "1");
    setSearchParams(next, { replace: true });
  }, [debouncedQuery, status, includeArchived, setSearchParams]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, status, includeArchived, sort, order, perPage]);

  const listParams = useMemo<SupplierListParams>(
    () => ({
      q: debouncedQuery || undefined,
      is_active:
        status === "active" ? true : status === "inactive" ? false : undefined,
      include_archived: includeArchived || undefined,
      sort,
      order,
      page,
      per_page: perPage,
    }),
    [debouncedQuery, status, includeArchived, sort, order, page, perPage],
  );

  const listQuery = useSuppliers(listParams);

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = listQuery.data?.total_pages ?? 1;

  const openCreate = () => {
    setEditId(null);
    setDialogOpen(true);
  };
  const openEdit = (id: number) => {
    setEditId(id);
    setDialogOpen(true);
  };

  const handleSaved = (id: number) => {
    if (editId == null) navigate(`/suppliers/${id}`);
  };

  const confirmArchive = () => {
    if (!archiveTarget) return;
    archiveSupplier.mutate(archiveTarget.id, {
      onSuccess: () => {
        toast.success(`Archived ${archiveTarget.name}`);
        setArchiveTarget(null);
      },
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Archive failed"),
    });
  };

  const columns: Column<ApiSupplier>[] = [
    {
      key: "name",
      header: "Supplier",
      render: (s) => (
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
            aria-hidden="true"
          >
            {initials(s.name)}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate font-medium">{s.name}</p>
              <SupplierStatusBadge supplier={s} />
            </div>
            <p className="font-mono text-xs text-muted-foreground">{s.code}</p>
          </div>
        </div>
      ),
    },
    {
      key: "contact",
      header: "Contact",
      render: (s) => (
        <div className="min-w-0 text-sm">
          {s.email ? (
            <p className="truncate">{s.email}</p>
          ) : (
            <p className="text-muted-foreground/60">—</p>
          )}
          <p className="text-muted-foreground">{s.phone || "—"}</p>
        </div>
      ),
    },
    {
      key: "terms",
      header: "Terms",
      render: (s) => (
        <div className="text-sm">
          <p>{s.payment_terms || "—"}</p>
          <p className="text-xs text-muted-foreground">
            {s.lead_time_days != null ? `Lead ${s.lead_time_days}d` : "Lead —"}
          </p>
        </div>
      ),
    },
    {
      key: "products",
      header: "Products",
      render: (s) => (
        <span className="tabular-nums">{formatNumber(s.product_count)}</span>
      ),
    },
    {
      key: "pos",
      header: "POs",
      render: (s) => <span className="tabular-nums">{formatNumber(s.po_count)}</span>,
    },
    {
      key: "purchased",
      header: "Total purchased",
      render: (s) => (
        <span className="font-semibold tabular-nums">
          {formatCurrency(s.total_purchased)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      className: "w-24",
      render: (s) => (
        <div
          className="flex items-center justify-end gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => openEdit(s.id)}
            aria-label={`Edit ${s.name}`}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-destructive"
            disabled={s.is_archived}
            onClick={() => setArchiveTarget(s)}
            aria-label={`Archive ${s.name}`}
          >
            <Archive className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Suppliers"
        description={
          listQuery.isPending
            ? "Loading suppliers…"
            : `${formatNumber(total)} registered suppliers`
        }
        actions={
          <Button onClick={openCreate}>
            <Plus /> New supplier
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="suppliers-search"
            name="q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, code, email, phone…"
            aria-label="Search suppliers"
            className="pl-9"
          />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-36" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <input
            id="suppliers-include-archived"
            name="include_archived"
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="h-4 w-4 rounded border-input accent-primary"
          />
          <label
            htmlFor="suppliers-include-archived"
            className="cursor-pointer text-sm text-muted-foreground"
          >
            Include archived
          </label>
        </div>
        <Select
          value={sort ?? "name"}
          onValueChange={(value) => setSort(value as SupplierListParams["sort"])}
        >
          <SelectTrigger className="w-44" aria-label="Sort suppliers">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">Sort: Name</SelectItem>
            <SelectItem value="code">Sort: Code</SelectItem>
            <SelectItem value="created">Sort: Newest</SelectItem>
            <SelectItem value="purchased">Sort: Total purchased</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => setOrder(order === "asc" ? "desc" : "asc")}
          aria-label={order === "asc" ? "Sort descending" : "Sort ascending"}
          title={order === "asc" ? "Ascending" : "Descending"}
        >
          {order === "asc" ? (
            <ArrowDownAZ className="h-4 w-4" />
          ) : (
            <ArrowUpAZ className="h-4 w-4" />
          )}
        </Button>
      </div>

      {listQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="font-medium text-destructive">Failed to load suppliers</p>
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
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(s) => String(s.id)}
            pageSize={items.length || 1}
            emptyTitle="No suppliers found"
            emptyDescription="Try a different search term, clear the filters, or add your first supplier."
            onRowClick={(s) => navigate(`/suppliers/${s.id}`)}
          />
          <PaginationFooter
            page={page}
            totalPages={totalPages}
            total={total}
            perPage={perPage}
            perPageOptions={PAGE_SIZES}
            noun="suppliers"
            onPageChange={setPage}
            onPerPageChange={setPerPage}
          />
        </>
      )}

      <PartnerFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        kind="supplier"
        partnerId={editId}
        onSaved={handleSaved}
      />

      <ConfirmDialog
        open={!!archiveTarget}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        title="Archive supplier?"
        description={`${archiveTarget?.name ?? "This supplier"} will be archived and hidden from active lists. You can restore them later by editing with restore enabled.`}
        confirmLabel="Archive"
        destructive
        busy={archiveSupplier.isPending}
        onConfirm={confirmArchive}
      />
    </div>
  );
}