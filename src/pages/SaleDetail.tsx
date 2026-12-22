import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Printer, ReceiptText, RotateCcw } from "lucide-react";

import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { customerById } from "@/data/partners";
import { sales } from "@/data/transactions";
import { formatCurrency, formatDateTime, lineTotal } from "@/lib/format";

export default function SaleDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const sale = sales.find((s) => s.id === id);

  if (!sale) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <ReceiptText className="h-12 w-12 text-muted-foreground/40" aria-hidden="true" />
        <h1 className="mt-4 text-xl font-semibold">Sale not found</h1>
        <Button asChild className="mt-6" variant="outline">
          <Link to="/sales">Back to sales</Link>
        </Button>
      </div>
    );
  }

  const customer = customerById(sale.customerId);

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="-ml-2">
        <ArrowLeft /> Back
      </Button>

      <PageHeader
        title={`Sale ${sale.number}`}
        description={`${formatDateTime(sale.date)} · ${sale.cashier}`}
        actions={
          <>
            {sale.status === "completed" && (
              <Button variant="outline">
                <RotateCcw /> Start return
              </Button>
            )}
            <Button>
              <Printer /> Print receipt
            </Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Items</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="text-right">Disc.</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sale.items.map((item) => (
                  <TableRow key={item.productId}>
                    <TableCell>
                      <Link to={`/products/${item.productId}`} className="font-medium hover:underline">
                        {item.name}
                      </Link>
                      <p className="font-mono text-xs text-muted-foreground">{item.sku}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{item.qty}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(item.unitPrice)}</TableCell>
                    <TableCell className="text-right tabular-nums">{item.discount ? `${item.discount}%` : "—"}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatCurrency(lineTotal(item.qty, item.unitPrice, item.discount))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="tabular-nums">{formatCurrency(sale.subtotal)}</span>
              </div>
              {sale.discountTotal > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Discounts</span>
                  <span className="tabular-nums">−{formatCurrency(sale.discountTotal)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">VAT</span>
                <span className="tabular-nums">{formatCurrency(sale.tax)}</span>
              </div>
              <Separator />
              <div className="flex justify-between text-base font-bold">
                <span>Total</span>
                <span className="tabular-nums">{formatCurrency(sale.total)}</span>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-muted-foreground">Status</span>
                <StatusBadge status={sale.status} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Payment</span>
                <span className="font-medium capitalize">{sale.paymentMethod}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Customer</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              {customer ? (
                <Link to={`/customers/${customer.id}`} className="font-medium hover:underline">
                  {customer.name}
                </Link>
              ) : (
                <span className="text-muted-foreground">Walk-in customer</span>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}