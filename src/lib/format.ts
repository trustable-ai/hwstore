export const formatCurrency = (value: number, currency = "EUR") =>
  new Intl.NumberFormat("en-IE", { style: "currency", currency, minimumFractionDigits: 2 }).format(value);

export const formatNumber = (value: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);

export const formatDate = (iso: string) => {
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso.replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

export const formatDateTime = (iso: string) => {
  const d = new Date(iso.replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

export const lineTotal = (qty: number, unitPrice: number, discount: number) =>
  qty * unitPrice * (1 - discount / 100);

/**
 * Round to cents with banker's rounding, mirroring the backend's
 * `Decimal.quantize(Decimal("0.01"))` (ROUND_HALF_EVEN) so the cart preview
 * matches the server-computed totals to the cent. The server remains
 * authoritative; this only keeps the on-screen preview honest.
 */
export const roundCents = (value: number): number => {
  const scaled = value * 100;
  const nearest = Math.round(scaled);
  // Within float noise of an exact half-cent boundary -> round to even.
  if (Math.abs(Math.abs(scaled - nearest) - 0.5) < 1e-6) {
    const lower = Math.floor(scaled);
    return (lower % 2 === 0 ? lower : lower + 1) / 100;
  }
  return nearest / 100;
};

export interface SaleLineMath {
  /** Net line amount after the line discount (what the server stores). */
  lineSub: number;
  /** Discount amount carved out of the gross (sale-level discount_total). */
  discountAmount: number;
  lineTax: number;
  lineTotal: number;
}

/**
 * Mirror of the backend `_line_totals`: discount first, tax added on top,
 * each step rounded to cents exactly like the Python Decimal math.
 */
export const saleLineMath = (
  qty: number,
  unitPrice: number,
  discountPct: number,
  taxRate: number,
): SaleLineMath => {
  const gross = qty * unitPrice;
  const lineSub = roundCents(gross * (1 - discountPct / 100));
  const discountAmount = roundCents((gross * discountPct) / 100);
  const lineTax = roundCents((lineSub * taxRate) / 100);
  return { lineSub, discountAmount, lineTax, lineTotal: roundCents(lineSub + lineTax) };
};

export const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");