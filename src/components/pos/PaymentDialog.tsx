/**
 * PaymentDialog — POS checkout with split payments.
 *
 * The cashier picks one or more tender lines (method + amount). The lines
 * must sum exactly to the sale total; the server re-validates everything and
 * stays authoritative. Cash lines can record the tendered amount (with quick
 * round-up suggestions) so the receipt can show change due.
 *
 * Idempotency: the parent generates one `idempotency_key` per checkout
 * session and keeps it across retries, so a failed submit can be retried
 * without ever creating a duplicate sale.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Banknote,
  Check,
  Loader2,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency, roundCents } from "@/lib/format";
import type { ApiPaymentMethod, SalePaymentInput } from "@/lib/api";
import { paymentIcon } from "@/components/pos/paymentUtils";
import { cn } from "@/lib/utils";

interface PaymentRow {
  key: string;
  method: string;
  amount: string;
  tendered: string;
  reference: string;
}

interface PaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Server-independent cart total the payments must sum to. */
  total: number;
  itemCount: number;
  /** Selected customer name, or null for a walk-in sale. */
  customerName: string | null;
  methods: ApiPaymentMethod[];
  methodsLoading: boolean;
  methodsError: boolean;
  onRetryMethods: () => void;
  submitting: boolean;
  submitError: string | null;
  onConfirm: (payments: SalePaymentInput[]) => void;
}

let rowCounter = 0;

function makeRow(method: string, total: number): PaymentRow {
  rowCounter += 1;
  return {
    key: `pay-row-${rowCounter}`,
    method,
    amount: total.toFixed(2),
    tendered: method === "cash" ? total.toFixed(2) : "",
    reference: "",
  };
}

/** Round-up tender suggestions (next 5/10/20/50 above the amount). */
function tenderSuggestions(amount: number): number[] {
  const out: number[] = [];
  for (const step of [5, 10, 20, 50]) {
    const up = Math.ceil(amount / step) * step;
    if (up > amount && !out.includes(up)) out.push(up);
  }
  return out.slice(0, 3);
}

export function PaymentDialog({
  open,
  onOpenChange,
  total,
  itemCount,
  customerName,
  methods,
  methodsLoading,
  methodsError,
  onRetryMethods,
  submitting,
  submitError,
  onConfirm,
}: PaymentDialogProps) {
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const prevOpen = useRef(false);

  // Seed a default single-payment row when the dialog opens.
  useEffect(() => {
    if (open && !prevOpen.current && methods.length > 0) {
      setRows([makeRow(methods[0].code, total)]);
    }
    prevOpen.current = open;
  }, [open, methods, total]);

  // The method registry can load after the dialog was already opened.
  useEffect(() => {
    if (open && rows.length === 0 && methods.length > 0 && !methodsLoading) {
      setRows([makeRow(methods[0].code, total)]);
    }
  }, [open, rows.length, methods, methodsLoading, total]);

  const methodByCode = useMemo(() => {
    const map = new Map<string, ApiPaymentMethod>();
    for (const m of methods) map.set(m.code, m);
    return map;
  }, [methods]);

  const parsed = useMemo(
    () =>
      rows.map((row) => ({
        row,
        amount: Number(row.amount),
        tendered: row.tendered.trim() === "" ? null : Number(row.tendered),
        method: methodByCode.get(row.method),
      })),
    [rows, methodByCode],
  );

  const paymentSum = useMemo(
    () => roundCents(parsed.reduce((sum, p) => sum + (Number.isFinite(p.amount) ? p.amount : 0), 0)),
    [parsed],
  );
  const remaining = roundCents(total - paymentSum);

  const errors = useMemo(() => {
    const list: string[] = [];
    if (methods.length === 0 && !methodsLoading) {
      list.push("No active payment methods are configured.");
    }
    parsed.forEach((p, index) => {
      const label = `Payment ${index + 1}`;
      if (!p.row.method) {
        list.push(`${label}: choose a payment method.`);
        return;
      }
      if (!Number.isFinite(p.amount) || p.amount <= 0) {
        list.push(`${label}: amount must be greater than 0.`);
      }
      if (p.tendered !== null && (!Number.isFinite(p.tendered) || p.tendered < p.amount)) {
        list.push(`${label}: tendered cannot be less than the amount.`);
      }
      if (p.method?.requires_reference && p.row.reference.trim() === "") {
        list.push(`${label}: a reference is required for ${p.method.label}.`);
      }
      if (p.row.method === "account" && !customerName) {
        list.push(`${label}: on-account payment requires a customer.`);
      }
    });
    if (rows.length > 0 && Math.round(remaining * 100) !== 0) {
      list.push(
        remaining > 0
          ? `Payments are ${formatCurrency(remaining)} short of the total.`
          : `Payments exceed the total by ${formatCurrency(-remaining)}.`,
      );
    }
    return list;
  }, [parsed, rows.length, remaining, methods.length, methodsLoading, customerName]);

  const canConfirm =
    rows.length > 0 && errors.length === 0 && !submitting && !methodsLoading;

  const updateRow = (key: string, patch: Partial<PaymentRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const changeMethod = (key: string, method: string) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.key !== key) return r;
        const isCash = method === "cash";
        return {
          ...r,
          method,
          // Cash rows track tendered cash; other methods clear it.
          tendered: isCash && r.tendered.trim() === "" ? r.amount : isCash ? r.tendered : "",
          reference: "",
        };
      }),
    );
  };

  const addSplit = () => {
    setRows((prev) => {
      const method = prev[prev.length - 1]?.method ?? methods[0]?.code ?? "cash";
      return [...prev, makeRow(method, Math.max(remaining, 0))];
    });
  };

  const removeRow = (key: string) =>
    setRows((prev) => prev.filter((r) => r.key !== key));

  const handleConfirm = () => {
    const payments: SalePaymentInput[] = parsed.map((p) => {
      const out: SalePaymentInput = {
        method: p.row.method,
        amount: roundCents(p.amount),
      };
      if (p.tendered !== null && Number.isFinite(p.tendered)) {
        out.tendered = roundCents(p.tendered);
      }
      const reference = p.row.reference.trim();
      if (reference) out.reference = reference;
      return out;
    });
    onConfirm(payments);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Complete sale</DialogTitle>
          <DialogDescription>
            {itemCount} {itemCount === 1 ? "item" : "items"} · total{" "}
            {formatCurrency(total)}
            {customerName ? ` · ${customerName}` : " · walk-in customer"}
          </DialogDescription>
        </DialogHeader>

        {methodsLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-9 w-40" />
          </div>
        ) : methodsError ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <AlertCircle className="h-8 w-8 text-destructive" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">
              Could not load payment methods.
            </p>
            <Button variant="outline" size="sm" onClick={onRetryMethods}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Retry
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {rows.map((row, index) => {
              const method = methodByCode.get(row.method);
              const Icon = paymentIcon(row.method);
              const isCash = row.method === "cash";
              const amountNum = Number(row.amount);
              const suggestions =
                isCash && Number.isFinite(amountNum) && amountNum > 0
                  ? tenderSuggestions(amountNum)
                  : [];
              return (
                <div key={row.key} className="space-y-2 rounded-md border p-3">
                  <div className="flex items-center gap-2">
                    <Select
                      value={row.method}
                      onValueChange={(value) => changeMethod(row.key, value)}
                    >
                      <SelectTrigger
                        className="h-9 flex-1"
                        aria-label={`Payment method for line ${index + 1}`}
                      >
                        <SelectValue placeholder="Method" />
                      </SelectTrigger>
                      <SelectContent>
                        {methods.map((m) => (
                          <SelectItem key={m.code} value={m.code}>
                            {m.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {method?.description ?? ""}
                    </span>
                    {rows.length > 1 && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={() => removeRow(row.key)}
                        aria-label={`Remove payment line ${index + 1}`}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>

                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Label
                        htmlFor={`pay-amount-${row.key}`}
                        className="text-xs text-muted-foreground"
                      >
                        Amount
                      </Label>
                      <Input
                        id={`pay-amount-${row.key}`}
                        name={`pay-amount-${row.key}`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={row.amount}
                        onChange={(e) => updateRow(row.key, { amount: e.target.value })}
                        className="mt-1 h-9"
                      />
                    </div>
                    {isCash && (
                      <div className="flex-1">
                        <Label
                          htmlFor={`pay-tendered-${row.key}`}
                          className="text-xs text-muted-foreground"
                        >
                          Tendered
                        </Label>
                        <Input
                          id={`pay-tendered-${row.key}`}
                          name={`pay-tendered-${row.key}`}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="Exact"
                          value={row.tendered}
                          onChange={(e) => updateRow(row.key, { tendered: e.target.value })}
                          className="mt-1 h-9"
                        />
                      </div>
                    )}
                  </div>

                  {isCash && suggestions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          updateRow(row.key, { tendered: row.amount })
                        }
                      >
                        <Banknote className="h-3 w-3" aria-hidden="true" />
                        Exact
                      </Button>
                      {suggestions.map((value) => (
                        <Button
                          key={value}
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            updateRow(row.key, { tendered: value.toFixed(2) })
                          }
                        >
                          {formatCurrency(value)}
                        </Button>
                      ))}
                    </div>
                  )}

                  {method?.requires_reference && (
                    <div>
                      <Label
                        htmlFor={`pay-reference-${row.key}`}
                        className="text-xs text-muted-foreground"
                      >
                        Reference
                      </Label>
                      <Input
                        id={`pay-reference-${row.key}`}
                        name={`pay-reference-${row.key}`}
                        autoComplete="off"
                        placeholder="Transfer / auth reference"
                        value={row.reference}
                        onChange={(e) =>
                          updateRow(row.key, { reference: e.target.value })
                        }
                        className="mt-1 h-9"
                      />
                    </div>
                  )}
                </div>
              );
            })}

            {rows.length < 6 && (
              <Button
                variant="outline"
                size="sm"
                onClick={addSplit}
                disabled={methods.length === 0 || remaining <= 0}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add split payment
              </Button>
            )}

            <div
              className={cn(
                "flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium",
                Math.round(remaining * 100) === 0
                  ? "bg-success/10 text-success"
                  : "bg-warning/10 text-warning",
              )}
              aria-live="polite"
            >
              <span>
                {Math.round(remaining * 100) === 0
                  ? "Payments balanced"
                  : remaining > 0
                    ? "Remaining to collect"
                    : "Overpaid"}
              </span>
              <span className="tabular-nums">
                {Math.round(remaining * 100) === 0
                  ? formatCurrency(total)
                  : formatCurrency(Math.abs(remaining))}
              </span>
            </div>
          </div>
        )}

        {errors.length > 0 && (
          <ul className="space-y-1" role="alert">
            {errors.map((error) => (
              <li
                key={error}
                className="flex items-start gap-1.5 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                {error}
              </li>
            ))}
          </ul>
        )}

        {submitError && (
          <p
            className="flex items-start gap-1.5 rounded-md bg-destructive/10 p-2 text-sm text-destructive"
            role="alert"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {submitError}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={!canConfirm}>
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-4 w-4" aria-hidden="true" />
            )}
            {submitting ? "Processing…" : `Confirm sale · ${formatCurrency(total)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}