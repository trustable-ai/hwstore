import { ClipboardList, Plus } from "lucide-react";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { supplierById } from "@/data/partners";
import { purchaseOrders } from "@/data/transactions";
import type { PurchaseOrder } from "@/data/types";
import { formatCurrency, formatDate } from "@/lib/format";

export default function PurchaseOrders() {
  const columns: Column<PurchaseOrder>[] = [
    {
      key: "number",
      header: "PO",
      sortable: true,
      sortValue: (p) => p.number,
      render: (p) => <span className="font-mono text-sm font-medium">{p.number}</span>,
    },
    {
      key: "supplier",
      header: "Supplier",
      sortable: true,
      sortValue: (p) => supplierById(p.supplierId)?.name ?? "",
      render: (p) => <span className="text-sm">{supplierById(p.supplierId)?.name ?? "—"}</span>,
    },
    {
      key: "date",
      header: "Ordered",
      sortable: true,
      sortValue: (p) => p.date,
      render: (p) => <span className="text-sm">{formatDate(p.date)}</span>,
    },
    {
      key: "expected",
      header: "Expected",
      sortable: true,
      sortValue: (p) => p.expectedDate,
      render: (p) => <span className="text-sm text-muted-foreground">{formatDate(p.expectedDate)}</span>,
    },
    {
      key: "items",
      header: "Lines",
      render: (p) => <span className="tabular-nums">{p.items.length}</span>,
    },
    {
      key: "total",
      header: "Total",
      sortable: true,
      sortValue: (p) => p.total,
      render: (p) => <span className="font-semibold tabular-nums">{formatCurrency(p.total)}</span>,
    },
    { key: "status", header: "Status", render: (p) => <StatusBadge status={p.status} /> },
  ];

  const open = purchaseOrders.filter((p) => p.status === "ordered" || p.status === "partial");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase Orders"
        description={`${purchaseOrders.length} orders · ${open.length} open · ${formatCurrency(open.reduce((n, p) => n + p.total, 0))} on order`}
        actions={
          <Button>
            <Plus /> New order
          </Button>
        }
      />
      <DataTable
        columns={columns}
        rows={purchaseOrders}
        rowKey={(p) => p.id}
        searchPlaceholder="Search PO, supplier…"
        searchValue={(p) => `${p.number} ${supplierById(p.supplierId)?.name ?? ""}`}
        emptyTitle="No purchase orders"
        emptyDescription="Order stock from your suppliers to keep shelves full."
        pageSize={10}
      />
      {purchaseOrders.length === 0 && (
        <div className="flex flex-col items-center py-10 text-center">
          <ClipboardList className="h-10 w-10 text-muted-foreground/40" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}