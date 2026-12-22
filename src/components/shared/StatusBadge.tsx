import { AlertTriangle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
  PurchaseOrderStatus,
  QuoteStatus,
  ReturnStatus,
  SaleStatus,
} from "@/data/types";

type Tone = "success" | "warning" | "info" | "destructive" | "muted" | "default";

const toneClass: Record<Tone, string> = {
  success: "bg-success/15 text-success",
  warning: "bg-warning/15 text-warning",
  info: "bg-info/15 text-info",
  destructive: "bg-destructive/15 text-destructive",
  muted: "bg-muted text-muted-foreground",
  default: "bg-primary/15 text-primary",
};

export function StatusBadge({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  const map: Record<string, { tone: Tone; label?: string; icon?: boolean }> = {
    // sales / returns
    completed: { tone: "success" },
    held: { tone: "warning" },
    refunded: { tone: "muted" },
    pending: { tone: "warning" },
    approved: { tone: "info" },
    rejected: { tone: "destructive" },
    // quotes
    draft: { tone: "muted" },
    sent: { tone: "info" },
    accepted: { tone: "success" },
    expired: { tone: "destructive" },
    // purchase orders
    ordered: { tone: "info" },
    partial: { tone: "warning" },
    received: { tone: "success" },
    cancelled: { tone: "muted" },
    // products
    active: { tone: "success" },
    archived: { tone: "muted" },
    invited: { tone: "warning" },
    disabled: { tone: "muted" },
    printed: { tone: "info" },
    // stock
    "in-stock": { tone: "success", label: "In stock" },
    "low-stock": { tone: "warning", label: "Low stock", icon: true },
    "out-of-stock": { tone: "destructive", label: "Out of stock", icon: true },
  };

  const entry = map[status] ?? { tone: "muted" as Tone };
  const label = entry.label ?? status.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <Badge
      variant="outline"
      className={cn("border-transparent", toneClass[entry.tone], className)}
    >
      {entry.icon && <AlertTriangle className="mr-1 h-3 w-3" />}
      {label}
    </Badge>
  );
}

export function stockStatus(stock: number, reorderLevel: number): "in-stock" | "low-stock" | "out-of-stock" {
  if (stock <= 0) return "out-of-stock";
  if (stock <= reorderLevel) return "low-stock";
  return "in-stock";
}

export function StockBadge({ stock, reorderLevel }: { stock: number; reorderLevel: number }) {
  return <StatusBadge status={stockStatus(stock, reorderLevel)} />;
}