// Domain types for the TrueERP hardware store frontend (mock-data stage).

export type ProductStatus = "active" | "low-stock" | "out-of-stock" | "archived";
export type Unit = "pc" | "m" | "kg" | "box" | "set" | "L" | "pair";

export interface Category {
  id: string;
  name: string;
  description: string;
  productCount: number;
}

export interface Brand {
  id: string;
  name: string;
  country: string;
  productCount: number;
  website?: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  categoryId: string;
  brandId?: string;
  unit: Unit;
  costPrice: number;
  retailPrice: number;
  stock: number;
  reorderLevel: number;
  location: string; // aisle/shelf code
  status: Exclude<ProductStatus, "low-stock" | "out-of-stock">;
  taxRate: number; // percentage
  description: string;
  createdAt: string;
  /** Public URL of the product photo, when available. */
  image?: string;
  /** True when pricing/stock values are illustrative sample data, not confirmed. */
  sampleData?: boolean;
}

export type CustomerType = "retail" | "trade" | "contractor";

export interface Customer {
  id: string;
  code: string;
  name: string;
  type: CustomerType;
  email: string;
  phone: string;
  address: string;
  city: string;
  vatNumber?: string;
  creditLimit: number;
  balance: number;
  totalSpent: number;
  orderCount: number;
  lastOrder: string;
}

export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  supplies: string; // main category supplied
  leadTimeDays: number;
  totalSpend: number;
  openOrders: number;
  rating: number; // 1-5
}

export interface LineItem {
  productId: string;
  name: string;
  sku: string;
  qty: number;
  unitPrice: number;
  discount: number; // percentage
}

export type PaymentMethod = "cash" | "card" | "transfer" | "account";
export type SaleStatus = "completed" | "held" | "refunded";

export interface Sale {
  id: string;
  number: string;
  date: string;
  customerId: string | null;
  cashier: string;
  items: LineItem[];
  subtotal: number;
  discountTotal: number;
  tax: number;
  total: number;
  paymentMethod: PaymentMethod;
  status: SaleStatus;
}

export type ReturnStatus = "pending" | "approved" | "completed" | "rejected";

export interface SalesReturn {
  id: string;
  number: string;
  saleNumber: string;
  date: string;
  customerId: string;
  items: LineItem[];
  total: number;
  reason: string;
  status: ReturnStatus;
  refundMethod: PaymentMethod;
}

export type QuoteStatus = "draft" | "sent" | "accepted" | "rejected" | "expired";

export interface Quote {
  id: string;
  number: string;
  date: string;
  customerId: string;
  validUntil: string;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  status: QuoteStatus;
}

export type PurchaseOrderStatus = "draft" | "ordered" | "partial" | "received" | "cancelled";

export interface PurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  date: string;
  expectedDate: string;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  status: PurchaseOrderStatus;
  notes?: string;
}

export interface GoodsReceipt {
  id: string;
  number: string;
  poNumber: string;
  supplierId: string;
  date: string;
  receivedBy: string;
  itemCount: number;
  qtyTotal: number;
  status: "draft" | "completed";
  notes?: string;
}

export type MovementType = "purchase" | "sale" | "return" | "adjustment" | "transfer" | "damage";

export interface StockMovement {
  id: string;
  date: string;
  productId: string;
  type: MovementType;
  qty: number; // signed
  reference: string;
  user: string;
  note?: string;
}

export type BarcodeType = "EAN13" | "CODE128" | "QR";

export interface BarcodeRecord {
  id: string;
  productId: string;
  barcode: string;
  type: BarcodeType;
  label: string;
  printedCount: number;
  status: "active" | "printed" | "disabled";
}

export type ExpenseCategory =
  | "Rent"
  | "Utilities"
  | "Salaries"
  | "Transport"
  | "Marketing"
  | "Maintenance"
  | "Supplies"
  | "Insurance"
  | "Other";

export interface Expense {
  id: string;
  date: string;
  category: ExpenseCategory;
  description: string;
  vendor: string;
  amount: number;
  paymentMethod: PaymentMethod;
  hasReceipt: boolean;
}

export type UserRole = "admin" | "manager" | "cashier" | "stock-keeper";

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: "active" | "invited" | "disabled";
  lastLogin: string;
}

export interface DashboardData {
  salesTrend: { label: string; revenue: number; orders: number }[];
  categorySales: { category: string; revenue: number }[];
  topProducts: { productId: string; name: string; qty: number; revenue: number }[];
  paymentMix: { method: PaymentMethod; amount: number }[];
  recentActivity: { id: string; text: string; time: string; kind: "sale" | "stock" | "purchase" | "customer" }[];
}