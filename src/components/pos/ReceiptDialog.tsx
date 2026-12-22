/**
 * ReceiptDialog — printable receipt preview shown after a completed sale.
 *
 * The backend returns a structured `receipt` object with every sale, so the
 * preview and the printed copy always show server-authoritative numbers.
 * Printing opens a small window with a thermal-receipt-styled HTML document
 * (the action returns JSON, not HTML, so the browser window is composed
 * client-side from the receipt payload).
 */

import { Printer, ReceiptText } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { ApiSale, ApiSaleReceipt } from "@/lib/api";
import { formatPaymentMethod } from "@/components/pos/paymentUtils";

interface ReceiptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sale: ApiSale | null;
  /** code -> registry label, so printed receipts use configured names. */
  methodLabels?: Record<string, string>;
}

const esc = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const formatQty = (qty: number): string =>
  Number(qty.toFixed(3)).toLocaleString("en-GB");

function buildReceiptHtml(
  receipt: ApiSaleReceipt,
  methodLabels?: Record<string, string>,
): string {
  const itemRows = receipt.items
    .map((item) => {
      const discount =
        item.discount_pct > 0
          ? `<div class="muted">discount ${item.discount_pct}%</div>`
          : "";
      return `<tr>
        <td>
          <div>${esc(item.product_name)}</div>
          <div class="muted">${esc(item.sku)} · ${formatQty(item.qty)} ${esc(item.unit)} × ${formatCurrency(item.unit_price)}</div>
          ${discount}
        </td>
        <td class="num">${formatCurrency(item.line_total)}</td>
      </tr>`;
    })
    .join("");

  const paymentRows = receipt.payments
    .map((payment) => {
      const label = formatPaymentMethod(payment.method, methodLabels?.[payment.method]);
      const extra =
        payment.tendered !== null && payment.tendered !== undefined
          ? ` (tendered ${formatCurrency(payment.tendered)}${
              payment.change !== null && payment.change !== undefined
                ? `, change ${formatCurrency(payment.change)}`
                : ""
            })`
          : "";
      return `<tr><td>${esc(label)}${extra}</td><td class="num">${formatCurrency(payment.amount)}</td></tr>`;
    })
    .join("");

  const discountRow =
    receipt.discount_total > 0
      ? `<tr><td>Discount</td><td class="num">−${formatCurrency(receipt.discount_total)}</td></tr>`
      : "";

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Receipt ${esc(receipt.number)}</title>
<style>
  body { font-family: "JetBrains Mono", "Courier New", monospace; width: 72mm; margin: 0 auto; padding: 6mm 2mm; color: #111; font-size: 11px; line-height: 1.45; }
  h1 { font-size: 15px; text-align: center; margin: 0 0 2px; letter-spacing: 0.5px; }
  .center { text-align: center; }
  .muted { color: #555; }
  table { width: 100%; border-collapse: collapse; margin: 4px 0; }
  td { text-align: left; vertical-align: top; padding: 2px 0; }
  .num { text-align: right; white-space: nowrap; }
  .grand td { font-weight: 700; font-size: 13px; border-top: 1px solid #111; padding-top: 4px; }
  .change td { font-weight: 700; }
  hr { border: none; border-top: 1px dashed #999; margin: 6px 0; }
</style>
</head>
<body>
  <h1>${esc(receipt.store?.name ?? "TrueERP")}</h1>
  ${receipt.store?.address ? `<div class="center muted">${esc(receipt.store.address)}</div>` : ""}
  <hr />
  <div>Receipt: <strong>${esc(receipt.number)}</strong></div>
  ${receipt.sold_at ? `<div>Date: ${esc(formatDateTime(receipt.sold_at))}</div>` : ""}
  <div>Customer: ${esc(receipt.customer?.name ?? "Walk-in customer")}</div>
  <hr />
  <table>${itemRows}</table>
  <hr />
  <table>
    <tr><td>Subtotal</td><td class="num">${formatCurrency(receipt.subtotal)}</td></tr>
    ${discountRow}
    <tr><td>VAT</td><td class="num">${formatCurrency(receipt.tax_total)}</td></tr>
    <tr class="grand"><td>TOTAL</td><td class="num">${formatCurrency(receipt.total)}</td></tr>
  </table>
  <hr />
  <table>${paymentRows}</table>
  ${
    receipt.change_due > 0
      ? `<table class="change"><tr><td>CHANGE DUE</td><td class="num">${formatCurrency(receipt.change_due)}</td></tr></table>`
      : ""
  }
  <hr />
  <div class="center muted">Thank you for your business!</div>
</body>
</html>`;
}

export function ReceiptDialog({
  open,
  onOpenChange,
  sale,
  methodLabels,
}: ReceiptDialogProps) {
  if (!sale) return null;
  const receipt = sale.receipt;

  const handlePrint = () => {
    const win = window.open("", "_blank", "width=420,height=680");
    if (!win) {
      toast.error("Popup blocked — allow popups for this site to print receipts.");
      return;
    }
    win.document.open();
    win.document.write(buildReceiptHtml(receipt, methodLabels));
    win.document.close();
    win.focus();
    // Give the written document a moment to parse, then print.
    window.setTimeout(() => {
      try {
        win.print();
      } catch {
        toast.error("Could not open the print dialog automatically.");
      }
    }, 300);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ReceiptText className="h-5 w-5 text-success" aria-hidden="true" />
            Sale {sale.number} completed
            {sale.duplicate && (
              <Badge variant="warning" className="ml-1">
                duplicate replay
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            {formatDateTime(sale.sold_at ?? sale.created_at ?? new Date().toISOString())}
            {" · "}
            {sale.customer?.name ?? "Walk-in customer"}
          </DialogDescription>
        </DialogHeader>

        {/* Paper-style preview of the server receipt */}
        <div className="scrollbar-thin max-h-[45vh] overflow-y-auto rounded-md border bg-muted/30 p-4">
          <div className="mx-auto max-w-[300px] rounded-sm bg-white p-4 font-mono text-[11px] leading-relaxed text-neutral-900 shadow-sm">
            <p className="text-center text-sm font-bold tracking-wide">
              {receipt.store?.name ?? "TrueERP"}
            </p>
            {receipt.store?.address && (
              <p className="text-center text-neutral-500">{receipt.store.address}</p>
            )}
            <div className="my-2 border-t border-dashed border-neutral-400" />
            <p>
              Receipt: <span className="font-bold">{receipt.number}</span>
            </p>
            {receipt.sold_at && <p>Date: {formatDateTime(receipt.sold_at)}</p>}
            <p>Customer: {receipt.customer?.name ?? "Walk-in customer"}</p>
            <div className="my-2 border-t border-dashed border-neutral-400" />
            {receipt.items.map((item, index) => (
              <div key={index} className="mb-1.5">
                <div className="flex justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate">{item.product_name}</span>
                  <span className="tabular-nums">
                    {formatCurrency(item.line_total)}
                  </span>
                </div>
                <div className="text-neutral-500">
                  {formatQty(item.qty)} {item.unit} × {formatCurrency(item.unit_price)}
                  {item.discount_pct > 0 && ` · −${item.discount_pct}%`}
                </div>
              </div>
            ))}
            <div className="my-2 border-t border-dashed border-neutral-400" />
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatCurrency(receipt.subtotal)}</span>
            </div>
            {receipt.discount_total > 0 && (
              <div className="flex justify-between">
                <span>Discount</span>
                <span className="tabular-nums">
                  −{formatCurrency(receipt.discount_total)}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span>VAT</span>
              <span className="tabular-nums">{formatCurrency(receipt.tax_total)}</span>
            </div>
            <div className="flex justify-between text-[13px] font-bold">
              <span>TOTAL</span>
              <span className="tabular-nums">{formatCurrency(receipt.total)}</span>
            </div>
            <div className="my-2 border-t border-dashed border-neutral-400" />
            {receipt.payments.map((payment, index) => (
              <div key={index} className="flex justify-between gap-2">
                <span>
                  {formatPaymentMethod(payment.method, methodLabels?.[payment.method])}
                  {payment.tendered !== null && payment.tendered !== undefined && (
                    <span className="text-neutral-500">
                      {" "}
                      (tendered {formatCurrency(payment.tendered)}
                      {payment.change !== null && payment.change !== undefined
                        ? `, change ${formatCurrency(payment.change)}`
                        : ""}
                      )
                    </span>
                  )}
                </span>
                <span className="tabular-nums">
                  {formatCurrency(payment.amount)}
                </span>
              </div>
            ))}
            {receipt.change_due > 0 && (
              <div className="flex justify-between font-bold">
                <span>CHANGE DUE</span>
                <span className="tabular-nums">
                  {formatCurrency(receipt.change_due)}
                </span>
              </div>
            )}
            <div className="my-2 border-t border-dashed border-neutral-400" />
            <p className="text-center text-neutral-500">
              Thank you for your business!
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handlePrint}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print receipt
          </Button>
          <Button onClick={() => onOpenChange(false)}>New sale</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}