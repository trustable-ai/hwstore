import { FileText, Plus, Send } from "lucide-react";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { customerById } from "@/data/partners";
import { quotes } from "@/data/transactions";
import type { Quote } from "@/data/types";
import { formatCurrency, formatDate } from "@/lib/format";

export default function Quotes() {
  const columns: Column<Quote>[] = [
    {
      key: "number",
      header: "Quote",
      sortable: true,
      sortValue: (q) => q.number,
      render: (q) => <span className="font-mono text-sm font-medium">{q.number}</span>,
    },
    {
      key: "date",
      header: "Issued",
      sortable: true,
      sortValue: (q) => q.date,
      render: (q) => <span className="text-sm">{formatDate(q.date)}</span>,
    },
    {
      key: "customer",
      header: "Customer",
      render: (q) => <span className="text-sm">{customerById(q.customerId)?.name ?? "—"}</span>,
    },
    {
      key: "items",
      header: "Lines",
      render: (q) => <span className="tabular-nums">{q.items.length}</span>,
    },
    {
      key: "validUntil",
      header: "Valid until",
      sortable: true,
      sortValue: (q) => q.validUntil,
      render: (q) => <span className="text-sm text-muted-foreground">{formatDate(q.validUntil)}</span>,
    },
    {
      key: "total",
      header: "Total",
      sortable: true,
      sortValue: (q) => q.total,
      render: (q) => <span className="font-semibold tabular-nums">{formatCurrency(q.total)}</span>,
    },
    { key: "status", header: "Status", render: (q) => <StatusBadge status={q.status} /> },
    {
      key: "actions",
      header: "",
      render: (q) =>
        q.status === "draft" ? (
          <Button variant="ghost" size="sm">
            <Send /> Send
          </Button>
        ) : null,
    },
  ];

  const accepted = quotes.filter((q) => q.status === "accepted");
  const winRate = quotes.length ? Math.round((accepted.length / quotes.length) * 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quotes"
        description={`${quotes.length} quotes · ${winRate}% acceptance rate · ${formatCurrency(accepted.reduce((n, q) => n + q.total, 0))} won`}
        actions={
          <Button>
            <Plus /> New quote
          </Button>
        }
      />
      <DataTable
        columns={columns}
        rows={quotes}
        rowKey={(q) => q.id}
        searchPlaceholder="Search quote, customer…"
        searchValue={(q) => `${q.number} ${customerById(q.customerId)?.name ?? ""}`}
        emptyTitle="No quotes"
        emptyDescription="Create a quote to price a job for a customer."
        pageSize={10}
      />
      {quotes.length === 0 && (
        <div className="flex flex-col items-center py-10 text-center">
          <FileText className="h-10 w-10 text-muted-foreground/40" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}