import { PackageCheck, Plus } from "lucide-react";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { supplierById } from "@/data/partners";
import { goodsReceipts } from "@/data/transactions";
import type { GoodsReceipt } from "@/data/types";
import { formatDate, formatNumber } from "@/lib/format";

export default function GoodsReceiving() {
  const columns: Column<GoodsReceipt>[] = [
    {
      key: "number",
      header: "Receipt",
      sortable: true,
      sortValue: (g) => g.number,
      render: (g) => <span className="font-mono text-sm font-medium">{g.number}</span>,
    },
    {
      key: "po",
      header: "Purchase order",
      render: (g) => <span className="font-mono text-xs text-muted-foreground">{g.poNumber}</span>,
    },
    {
      key: "supplier",
      header: "Supplier",
      render: (g) => <span className="text-sm">{supplierById(g.supplierId)?.name ?? "—"}</span>,
    },
    {
      key: "date",
      header: "Received",
      sortable: true,
      sortValue: (g) => g.date,
      render: (g) => <span className="text-sm">{formatDate(g.date)}</span>,
    },
    {
      key: "receivedBy",
      header: "Received by",
      render: (g) => <span className="text-sm text-muted-foreground">{g.receivedBy}</span>,
    },
    {
      key: "qty",
      header: "Qty",
      sortable: true,
      sortValue: (g) => g.qtyTotal,
      render: (g) => <span className="tabular-nums">{formatNumber(g.qtyTotal)}</span>,
    },
    {
      key: "notes",
      header: "Notes",
      render: (g) =>
        g.notes ? (
          <span className="line-clamp-1 max-w-[220px] text-sm text-muted-foreground" title={g.notes}>
            {g.notes}
          </span>
        ) : (
          <span className="text-muted-foreground/50">—</span>
        ),
    },
    { key: "status", header: "Status", render: (g) => <StatusBadge status={g.status} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Goods Receiving"
        description={`${goodsReceipts.length} receipts · ${formatNumber(goodsReceipts.reduce((n, g) => n + g.qtyTotal, 0))} units received`}
        actions={
          <Button>
            <Plus /> New receipt
          </Button>
        }
      />
      <DataTable
        columns={columns}
        rows={goodsReceipts}
        rowKey={(g) => g.id}
        searchPlaceholder="Search receipt, PO, supplier…"
        searchValue={(g) => `${g.number} ${g.poNumber} ${supplierById(g.supplierId)?.name ?? ""} ${g.receivedBy}`}
        emptyTitle="No receipts yet"
        emptyDescription="Post a goods receipt when a supplier delivery arrives."
        pageSize={10}
      />
      {goodsReceipts.length === 0 && (
        <div className="flex flex-col items-center py-10 text-center">
          <PackageCheck className="h-10 w-10 text-muted-foreground/40" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}