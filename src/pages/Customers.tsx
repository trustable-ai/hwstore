/**
 * Customers — server-backed customer management.
 *
 * List, search, filter and paginate through PostgreSQL via /api/my/v1/customers.
 * Supports customer-type and status filters, server-side search (name / code /
 * email / phone / VAT), sorting, pagination, creation, inline editing and
 * archiving. All data comes from the live backend; no mock customer data.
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
import { useArchiveCustomer, useCustomers } from "@/hooks/usePartners";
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
import type { ApiCustomer, CustomerListParams } from "@/lib/api";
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

const typeLabel: Record<string, string> = {
  retail: "Retail",
  trade: "Trade",
  contractor: "Contractor",
};

function CustomerStatusBadge({ customer }: { customer: ApiCustomer }) {
  if (customer.is_archived)
    return <Badge variant="muted">Archived</Badge>;
  if (!customer.is_active)
    return <Badge variant="muted">Inactive</Badge>;
  return <Badge variant="success">Active</Badge>;
}

export default function Customers() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const debouncedQuery = useDebounced(query);
  const [type, setType] = useState(searchParams.get("type") ?? "all");
  const [status, setStatus] = useState(searchParams.get("status") ?? "all");
  const [includeArchived, setIncludeArchived] = useState(
    searchParams.get("archived") === "1",
  );
  const [sort, setSort] = useState<CustomerListParams["sort"]>("name");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ApiCustomer | null>(null);

  const archiveCustomer = useArchiveCustomer();

  // Keep URL params in sync so filtered views are shareable/bookmarkable.
  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery) next.set("q", debouncedQuery);
    if (type !== "all") next.set("type", type);
    if (status !== "all") next.set("status", status);
    if (includeArchived) next.set("archived", "1");
    setSearchParams(next, { replace: true });
  }, [debouncedQuery, type, status, includeArchived, setSearchParams]);

  // Reset to page 1 whenever the query shape changes.
  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, type, status, includeArchived, sort, order, perPage]);

  const listParams = useMemo<CustomerListParams>(
    () => ({
      q: debouncedQuery || undefined,
      customer_type:
        type !== "all" ? (type as CustomerListParams["customer_type"]) : undefined,
      is_active:
        status === "active" ? true : status === "inactive" ? false : undefined,
      include_archived: includeArchived || undefined,
      sort,
      order,
      page,
      per_page: perPage,
    }),
    [debouncedQuery, type, status, includeArchived, sort, order, page, perPage],
  );

  const listQuery = useCustomers(listParams);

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
    if (editId == null) navigate(`/customers/${id}`);
  };

  const confirmArchive = () => {
    if (!archiveTarget) return;
    archiveCustomer.mutate(archiveTarget.id, {
      onSuccess: () => {
        toast.success(`Archived ${archiveTarget.name}`);
        setArchiveTarget(null);
      },
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Archive failed"),
    });
  };

  const columns: Column<ApiCustomer>[] = [
    {
      key: "name",
      header: "Customer",
      render: (c) => (
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
            aria-hidden="true"
          >
            {initials(c.name)}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate font-medium">{c.name}</p>
              <CustomerStatusBadge customer={c} />
            </div>
            <p className="font-mono text-xs text-muted-foreground">{c.code}</p>
          </div>
        </div>
      ),
    },
    {
      key: "type",
      header: "Type",
      render: (c) => (
        <span className="text-sm text-muted-foreground">
          {typeLabel[c.customer_type] ?? c.customer_type}
        </span>
      ),
    },
    {
      key: "contact",
      header: "Contact",
      render: (c) => (
        <div className="min-w-0 text-sm">
          {c.email ? (
            <p className="truncate">{c.email}</p>
          ) : (
            <p className="text-muted-foreground/60">—</p>
          )}
          <p className="text-muted-foreground">{c.phone || "—"}</p>
        </div>
      ),
    },
    {
      key: "balance",
      header: "Balance",
      render: (c) => (
        <div className="text-sm">
          {c.balance > 0 ? (
            <p className="font-medium text-warning tabular-nums">
              {formatCurrency(c.balance)}
            </p>
          ) : (
            <p className="text-muted-foreground tabular-nums">
              {formatCurrency(0)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Limit {formatCurrency(c.credit_limit)}
          </p>
        </div>
      ),
    },
    {
      key: "orders",
      header: "Orders",
      render: (c) => (
        <span className="tabular-nums">{formatNumber(c.sales_count)}</span>
      ),
    },
    {
      key: "spent",
      header: "Total spent",
      render: (c) => (
        <span className="font-semibold tabular-nums">
          {formatCurrency(c.total_spent)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      className: "w-24",
      render: (c) => (
        <div
          className="flex items-center justify-end gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => openEdit(c.id)}
            aria-label={`Edit ${c.name}`}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-destructive"
            disabled={c.is_archived}
            onClick={() => setArchiveTarget(c)}
            aria-label={`Archive ${c.name}`}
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
        title="Customers"
        description={
          listQuery.isPending
            ? "Loading customers…"
            : `${formatNumber(total)} registered customers`
        }
        actions={
          <Button onClick={openCreate}>
            <Plus /> New customer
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
            id="customers-search"
            name="q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, code, email, phone…"
            aria-label="Search customers"
            className="pl-9"
          />
        </div>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-36" aria-label="Filter by customer type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="retail">Retail</SelectItem>
            <SelectItem value="trade">Trade</SelectItem>
            <SelectItem value="contractor">Contractor</SelectItem>
          </SelectContent>
        </Select>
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
            id="customers-include-archived"
            name="include_archived"
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="h-4 w-4 rounded border-input accent-primary"
          />
          <label
            htmlFor="customers-include-archived"
            className="cursor-pointer text-sm text-muted-foreground"
          >
            Include archived
          </label>
        </div>
        <Select
          value={sort ?? "name"}
          onValueChange={(value) => setSort(value as CustomerListParams["sort"])}
        >
          <SelectTrigger className="w-40" aria-label="Sort customers">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">Sort: Name</SelectItem>
            <SelectItem value="code">Sort: Code</SelectItem>
            <SelectItem value="created">Sort: Newest</SelectItem>
            <SelectItem value="spent">Sort: Total spent</SelectItem>
            <SelectItem value="balance">Sort: Balance</SelectItem>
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
          <p className="font-medium text-destructive">Failed to load customers</p>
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
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(c) => String(c.id)}
            pageSize={items.length || 1}
            emptyTitle="No customers found"
            emptyDescription="Try a different search term, clear the filters, or add your first customer."
            onRowClick={(c) => navigate(`/customers/${c.id}`)}
          />
          <PaginationFooter
            page={page}
            totalPages={totalPages}
            total={total}
            perPage={perPage}
            perPageOptions={PAGE_SIZES}
            noun="customers"
            onPageChange={setPage}
            onPerPageChange={setPerPage}
          />
        </>
      )}

      <PartnerFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        kind="customer"
        partnerId={editId}
        onSaved={handleSaved}
      />

      <ConfirmDialog
        open={!!archiveTarget}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        title="Archive customer?"
        description={`${archiveTarget?.name ?? "This customer"} will be archived and hidden from active lists. You can restore them later by editing with restore enabled.`}
        confirmLabel="Archive"
        destructive
        busy={archiveCustomer.isPending}
        onConfirm={confirmArchive}
      />
    </div>
  );
}