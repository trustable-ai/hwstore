import { useNavigate } from "react-router-dom";
import { Download, Plus } from "lucide-react";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { customerById } from "@/data/partners";
import { sales } from "@/data/transactions";
import type { Sale } from "@/data/types";
import { formatCurrency, formatDateTime } from "@/lib/format";

const paymentLabel: Record<Sale["paymentMethod"], string> = {
  cash: "Cash",
  card: "Card",
  transfer: "Transfer",
  account: "Account",
};

export default function Sales() {
  const navigate = useNavigate();

  const columns: Column<Sale>[] = [
    {
      key: "number",
      header: "Sale",
      sortable: true,
      sortValue: (s) => s.number,
      render: (s) => <span className="font-mono text-sm font-medium">{s.number}</span>,
    },
    {
      key: "date",
      header: "Date",
      sortable: true,
      sortValue: (s) => s.date,
      render: (s) => <span className="text-sm">{formatDateTime(s.date)}</span>,
    },
    {
      key: "customer",
      header: "Customer",
      render: (s) => {
        const c = customerById(s.customerId);
        return <span className="text-sm">{c && c.id !== "c-001" ? c.name : "Walk-in"}</span>;
      },
    },
    { key: "cashier", header: "Cashier", render: (s) => <span className="text-sm text-muted-foreground">{s.cashier}</span> },
    {
      key: "items",
      header: "Items",
      render: (s) => <span className="tabular-nums">{s.items.reduce((n, i) => n + i.qty, 0)}</span>,
    },
    {
      key: "payment",
      header: "Payment",
      render: (s) => <span className="text-sm">{paymentLabel[s.paymentMethod]}</span>,
    },
    {
      key: "total",
      header: "Total",
      sortable: true,
      sortValue: (s) => s.total,
      render: (s) => <span className="font-semibold tabular-nums">{formatCurrency(s.total)}</span>,
    },
    { key: "status", header: "Status", render: (s) => <StatusBadge status={s.status} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales"
        description={`${sales.length} sales recorded · ${formatCurrency(sales.filter((s) => s.status === "completed").reduce((n, s) => n + s.total, 0))} completed`}
        actions={
          <>
            <Button variant="outline">
              <Download /> Export
            </Button>
            <Button>
              <Plus /> New sale
            </Button>
          </>
        }
      />
      <DataTable
        columns={columns}
        rows={sales}
        rowKey={(s) => s.id}
        searchPlaceholder="Search sale number, customer…"
        searchValue={(s) => `${s.number} ${s.cashier} ${customerById(s.customerId)?.name ?? "walk-in"}`}
        onRowClick={(s) => navigate(`/sales/${s.id}`)}
        pageSize={10}
      />
    </div>
  );
}