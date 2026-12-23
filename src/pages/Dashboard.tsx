import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Euro,
  Package,
  ShoppingCart,
  TrendingUp,
  Users,
} from "lucide-react";

import { PageHeader } from "@/components/shared/PageHeader";
import { StatCard } from "@/components/shared/StatCard";
import { AreaChart, BarChart, DonutChart } from "@/components/shared/Charts";
import { ProductImage } from "@/components/shared/ProductImage";
import { StockBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { dashboard } from "@/data/operations";
import { products } from "@/data/catalog";
import { formatCurrency, formatNumber } from "@/lib/format";

const paymentLabels: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  transfer: "Bank transfer",
  account: "On account",
};

export default function Dashboard() {
  const lowStock = products
    .filter((p) => p.stock <= p.reorderLevel)
    .sort((a, b) => a.stock / (a.reorderLevel || 1) - b.stock / (b.reorderLevel || 1))
    .slice(0, 5);

  const todayRevenue = 4238.65;
  const todayOrders = 37;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Saturday, 21 June 2025 — BuildPro Hardware, Brescia"
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/reports">View reports</Link>
            </Button>
            <Button asChild>
              <Link to="/pos">
                <ShoppingCart /> Open POS
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Revenue today"
          value={formatCurrency(todayRevenue)}
          delta="+12.4%"
          deltaLabel="vs yesterday"
          icon={Euro}
          tone="default"
        />
        <StatCard
          label="Orders today"
          value={formatNumber(todayOrders)}
          delta="+5.1%"
          deltaLabel="vs yesterday"
          icon={ShoppingCart}
          tone="info"
        />
        <StatCard
          label="June revenue"
          value={formatCurrency(42350)}
          delta="-11.0%"
          deltaLabel="vs May"
          icon={TrendingUp}
          tone="success"
        />
        <StatCard
          label="Active customers"
          value="1,284"
          delta="+38"
          deltaLabel="this month"
          icon={Users}
          tone="warning"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Revenue trend</CardTitle>
            <CardDescription>Monthly revenue, January – June 2025</CardDescription>
          </CardHeader>
          <CardContent>
            <AreaChart
              data={dashboard.salesTrend.map((d) => ({ label: d.label, value: d.revenue }))}
              valueFormatter={(v) => formatCurrency(v)}
              ariaLabel="Monthly revenue trend"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment mix</CardTitle>
            <CardDescription>June 2025, by value</CardDescription>
          </CardHeader>
          <CardContent>
            <DonutChart
              data={dashboard.paymentMix.map((d) => ({
                label: paymentLabels[d.method],
                value: d.amount,
              }))}
              centerValue={formatCurrency(42350)}
              centerLabel="June"
              ariaLabel="Payment methods distribution"
            />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Sales by category</CardTitle>
            <CardDescription>June 2025</CardDescription>
          </CardHeader>
          <CardContent>
            <BarChart
              data={dashboard.categorySales.map((d) => ({ label: d.category, value: d.revenue }))}
              valueFormatter={(v) => formatCurrency(v)}
              ariaLabel="Sales by category"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Low stock alerts</CardTitle>
              <CardDescription>At or below reorder level</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link to="/inventory">
                All <ArrowRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {lowStock.map((p) => (
              <div key={p.id} className="flex items-center gap-3">
                {p.image ? (
                  <ProductImage
                    src={p.image}
                    alt={p.name}
                    className="h-9 w-9 shrink-0 rounded-md bg-muted"
                    iconClassName="h-4 w-4"
                  />
                ) : (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-warning/15 text-warning">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <Link to={`/products/${p.id}`} className="block truncate text-sm font-medium hover:underline">
                    {p.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {p.stock} left · reorder at {p.reorderLevel}
                  </p>
                </div>
                <StockBadge stock={p.stock} reorderLevel={p.reorderLevel} />
              </div>
            ))}
            <Button asChild variant="outline" className="w-full">
              <Link to="/purchase-orders">
                <Package /> Create purchase order
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Top products</CardTitle>
            <CardDescription>Best sellers, June 2025</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {dashboard.topProducts.map((p, i) => (
                <li key={p.productId} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link to={`/products/${p.productId}`} className="block truncate text-sm font-medium hover:underline">
                      {p.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">{formatNumber(p.qty)} units sold</p>
                  </div>
                  <span className="text-sm font-semibold tabular-nums">{formatCurrency(p.revenue)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
            <CardDescription>Today at the counter and warehouse</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {dashboard.recentActivity.map((a) => (
                <li key={a.id} className="flex items-start gap-3 text-sm">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="leading-snug">{a.text}</p>
                    <p className="text-xs text-muted-foreground">Today {a.time}</p>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}