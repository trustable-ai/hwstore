/**
 * Shared metadata for stock movement types and document types.
 *
 * These mirror the backend vocabularies in
 * `packages/v1/stock-movements/stock_movements.py` (MOVEMENT_TYPES /
 * DOC_TYPES) so every screen labels and colors movements consistently.
 */

export const MOVEMENT_TYPES = [
  "purchase",
  "sale",
  "sale_return",
  "adjustment",
  "transfer",
  "damage",
  "count",
] as const;

export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  purchase: "Purchase",
  sale: "Sale",
  sale_return: "Sale return",
  adjustment: "Adjustment",
  transfer: "Transfer",
  damage: "Damage",
  count: "Count",
};

export type MovementBadgeVariant =
  | "success"
  | "destructive"
  | "info"
  | "warning"
  | "muted";

export const MOVEMENT_TYPE_VARIANT: Record<string, MovementBadgeVariant> = {
  purchase: "success",
  sale: "destructive",
  sale_return: "info",
  adjustment: "warning",
  transfer: "muted",
  damage: "destructive",
  count: "info",
};

export const DOC_TYPES = [
  "sale",
  "return",
  "quote",
  "po",
  "receipt",
  "adjustment",
  "transfer",
] as const;

export const DOC_TYPE_LABELS: Record<string, string> = {
  sale: "Sale",
  return: "Return",
  quote: "Quote",
  po: "Purchase order",
  receipt: "Goods receipt",
  adjustment: "Adjustment",
  transfer: "Transfer",
};