import { useState } from "react";
import { CalendarDays, Download } from "lucide-react";

import { PageHeader } from "@/components/shared/PageHeader";
import { AreaChart, BarChart, DonutChart } from "@/components/shared/Charts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { dashboard } from "@/data/operations";
import { expenses } from "@/data/operations";
import { formatCurrency } from "@/lib/format";

type Range = "6m" | "ytd" | "30d";

const paymentLabels: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  transfer: "Bank transfer",
  account: "On account",
};

export default function Reports() {
  const [range, setRange] = useState<Range>("6m");

  const trend =
    range === "6m"
      ? dashboard.salesTrend
      : range === "ytd"
        ? dashboard.salesTrend.slice(0, 6)
        : dashboard.salesTrend.slice(-4);

  const totalRevenue = trend.reduce((n, d) => n + d.revenue, 0);
  const totalOrders = trend.reduce((n, d) => n + d.orders, 0);
  const avgBasket = totalOrders > 0 ? totalRevenue / totalOrders : 0;
  const totalExpenses = expenses.reduce((n, e) => n + e.amount, 0);
  const grossProfit = totalRevenue - totalExpenses;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Sales, margin and expense analytics"
        actions={
          <>
            <Select value={range} onValueChange={(v) => setRange(v as Range)}>
              <SelectTrigger className="w-40" aria-label="Report period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="6m">Last 6 months</SelectItem>
                <SelectItem value="ytd">Year to date</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline">
              <Download /> Export PDF
            </Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-5">
          <p className="text-sm text-muted-foreground">Revenue</p>
          <p className="mt-1 text-2xl font-bold">{formatCurrency(totalRevenue)}</p>
        </Card>
        <Card className="p-5">
          <p className="text-sm text-muted-foreground">Orders</p>
          <p className="mt-1 text-2xl font-bold">{totalOrders.toLocaleString()}</p>
        </Card>
        <Card className="p-5">
          <p className="text-sm text-muted-foreground">Average basket</p>
          <p className="mt-1 text-2xl font-bold">{formatCurrency(avgBasket)}</p>
        </Card>
        <Card className="p-5">
          <p className="text-sm text-muted-foreground">Gross profit</p>
          <p className="mt-1 text-2xl font-bold text-success">{formatCurrency(grossProfit)}</p>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Revenue & orders
            </CardTitle>
            <CardDescription>Monthly performance for the selected period</CardDescription>
          </CardHeader>
          <CardContent>
            <AreaChart
              data={trend.map((d) => ({ label: d.label, value: d.revenue }))}
              valueFormatter={(v) => formatCurrency(v)}
              ariaLabel="Revenue by month"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment mix</CardTitle>
            <CardDescription>How customers pay</CardDescription>
          </CardHeader>
          <CardContent>
            <DonutChart
              data={dashboard.paymentMix.map((d) => ({ label: paymentLabels[d.method], value: d.amount }))}
              ariaLabel="Payment methods"
            />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Category performance</CardTitle>
            <CardDescription>Revenue by product category</CardDescription>
          </CardHeader>
          <CardContent>
            <BarChart
              data={dashboard.categorySales.map((d) => ({ label: d.category, value: d.revenue }))}
              valueFormatter={(v) => formatCurrency(v)}
              ariaLabel="Revenue by category"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Top products</CardTitle>
            <CardDescription>By revenue</CardDescription>
          </CardHeader>
          <CardContent>
            <BarChart
              data={dashboard.topProducts.map((p) => ({ label: p.name, value: Math.round(p.revenue) }))}
              valueFormatter={(v) => formatCurrency(v)}
              ariaLabel="Top products by revenue"
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}