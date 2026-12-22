import { useMemo, useState } from "react";
import { Plus, Receipt, Wallet } from "lucide-react";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatCard } from "@/components/shared/StatCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { expenses } from "@/data/operations";
import type { Expense, ExpenseCategory } from "@/data/types";
import { formatCurrency, formatDate } from "@/lib/format";

const categories: ExpenseCategory[] = [
  "Rent",
  "Utilities",
  "Salaries",
  "Transport",
  "Marketing",
  "Maintenance",
  "Supplies",
  "Insurance",
  "Other",
];

export default function ExpensesPage() {
  const [category, setCategory] = useState("all");

  const rows = useMemo(
    () => (category === "all" ? expenses : expenses.filter((e) => e.category === category)),
    [category],
  );

  const byCategory = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    for (const e of expenses) map.set(e.category, (map.get(e.category) ?? 0) + e.amount);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, []);

  const total = expenses.reduce((n, e) => n + e.amount, 0);
  const maxCat = byCategory[0]?.[1] ?? 1;

  const columns: Column<Expense>[] = [
    {
      key: "date",
      header: "Date",
      sortable: true,
      sortValue: (e) => e.date,
      render: (e) => <span className="text-sm">{formatDate(e.date)}</span>,
    },
    {
      key: "category",
      header: "Category",
      sortable: true,
      sortValue: (e) => e.category,
      render: (e) => <span className="text-sm font-medium">{e.category}</span>,
    },
    {
      key: "description",
      header: "Description",
      render: (e) => <span className="line-clamp-1 max-w-[260px] text-sm" title={e.description}>{e.description}</span>,
    },
    { key: "vendor", header: "Vendor", render: (e) => <span className="text-sm text-muted-foreground">{e.vendor}</span> },
    {
      key: "amount",
      header: "Amount",
      sortable: true,
      sortValue: (e) => e.amount,
      render: (e) => <span className="font-semibold tabular-nums">{formatCurrency(e.amount)}</span>,
    },
    {
      key: "receipt",
      header: "Receipt",
      render: (e) =>
        e.hasReceipt ? (
          <Receipt className="h-4 w-4 text-success" aria-label="Receipt attached" />
        ) : (
          <span className="text-xs text-muted-foreground/60">Missing</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        description="Operating costs for June 2025"
        actions={
          <Button>
            <Plus /> New expense
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-2">
          <StatCard label="Total June expenses" value={formatCurrency(total)} icon={Wallet} tone="destructive" />
          <StatCard
            label="Largest category"
            value={byCategory[0]?.[0] ?? "—"}
            delta={byCategory[0] ? formatCurrency(byCategory[0][1]) : undefined}
            icon={Wallet}
            tone="warning"
          />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">By category</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {byCategory.slice(0, 5).map(([cat, amount]) => (
              <div key={cat} className="text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{cat}</span>
                  <span className="font-medium tabular-nums">{formatCurrency(amount)}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(amount / maxCat) * 100}%` }} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Select value={category} onValueChange={setCategory}>
        <SelectTrigger className="w-48" aria-label="Filter by category">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All categories</SelectItem>
          {categories.map((c) => (
            <SelectItem key={c} value={c}>
              {c}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(e) => e.id}
        searchPlaceholder="Search description, vendor…"
        searchValue={(e) => `${e.description} ${e.vendor} ${e.category}`}
        pageSize={10}
      />
    </div>
  );
}