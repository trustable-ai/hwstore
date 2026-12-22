import { Plus } from "lucide-react";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { customerById } from "@/data/partners";
import { salesReturns } from "@/data/transactions";
import type { SalesReturn } from "@/data/types";
import { formatCurrency, formatDate } from "@/lib/format";

export default function SalesReturns() {
  const columns: Column<SalesReturn>[] = [
    {
      key: "number",
      header: "Return",
      sortable: true,
      sortValue: (r) => r.number,
      render: (r) => <span className="font-mono text-sm font-medium">{r.number}</span>,
    },
    {
      key: "sale",
      header: "Original sale",
      render: (r) => <span className="font-mono text-xs text-muted-foreground">{r.saleNumber}</span>,
    },
    {
      key: "date",
      header: "Date",
      sortable: true,
      sortValue: (r) => r.date,
      render: (r) => <span className="text-sm">{formatDate(r.date)}</span>,
    },
    {
      key: "customer",
      header: "Customer",
      render: (r) => <span className="text-sm">{customerById(r.customerId)?.name ?? "—"}</span>,
    },
    {
      key: "reason",
      header: "Reason",
      render: (r) => <span className="line-clamp-1 max-w-[240px] text-sm text-muted-foreground" title={r.reason}>{r.reason}</span>,
    },
    {
      key: "total",
      header: "Refund",
      sortable: true,
      sortValue: (r) => r.total,
      render: (r) => <span className="font-semibold tabular-nums">{formatCurrency(r.total)}</span>,
    },
    { key: "status", header: "Status", render: (r) => <StatusBadge status={r.status} /> },
  ];

  const pending = salesReturns.filter((r) => r.status === "pending").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales Returns"
        description={`${salesReturns.length} returns · ${pending} awaiting approval`}
        actions={
          <Button>
            <Plus /> New return
          </Button>
        }
      />
      <DataTable
        columns={columns}
        rows={salesReturns}
        rowKey={(r) => r.id}
        searchPlaceholder="Search return, sale, customer…"
        searchValue={(r) => `${r.number} ${r.saleNumber} ${customerById(r.customerId)?.name ?? ""} ${r.reason}`}
        pageSize={10}
      />
    </div>
  );
}