/**
 * Shared helpers for rendering payment methods in the POS dialogs.
 */

import {
  Banknote,
  CreditCard,
  Gift,
  Landmark,
  UserRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  cash: Banknote,
  card: CreditCard,
  transfer: Landmark,
  account: UserRound,
  gift_card: Gift,
};

const LABELS: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  transfer: "Bank transfer",
  account: "On account",
  gift_card: "Gift card",
};

/** Icon for a payment-method code (falls back to a generic wallet). */
export function paymentIcon(code: string): LucideIcon {
  return ICONS[code] ?? Wallet;
}

/**
 * Human label for a payment-method code. The registry's own `label` is
 * preferred when available; this is the fallback for stored documents
 * (receipts) that only carry the code.
 */
export function formatPaymentMethod(code: string, registryLabel?: string | null): string {
  if (registryLabel) return registryLabel;
  if (LABELS[code]) return LABELS[code];
  return code
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}