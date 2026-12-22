import { NavLink } from "react-router-dom";
import {
  Barcode,
  BarChart3,
  Boxes,
  ClipboardList,
  FileText,
  Hammer,
  LayoutDashboard,
  Package,
  PackageSearch,
  ReceiptText,
  RotateCcw,
  Settings,
  ShoppingCart,
  Tags,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { useInventorySummary } from "@/hooks/useInventory";
import { cn } from "@/lib/utils";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

export const navSections: NavSection[] = [
  {
    title: "Overview",
    items: [{ to: "/dashboard", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    title: "Sales",
    items: [
      { to: "/pos", label: "Point of Sale", icon: ShoppingCart, badge: "F2" },
      { to: "/sales", label: "Sales", icon: ReceiptText },
      { to: "/sales-returns", label: "Sales Returns", icon: RotateCcw },
      { to: "/quotes", label: "Quotes", icon: FileText },
    ],
  },
  {
    title: "Catalog",
    items: [
      { to: "/products", label: "Products", icon: Package },
      { to: "/categories", label: "Categories", icon: Tags },
      { to: "/brands", label: "Brands", icon: Hammer },
      { to: "/barcodes", label: "Barcodes", icon: Barcode },
    ],
  },
  {
    title: "Partners",
    items: [
      { to: "/customers", label: "Customers", icon: Users },
      { to: "/suppliers", label: "Suppliers", icon: Truck },
    ],
  },
  {
    title: "Purchasing",
    items: [
      { to: "/purchase-orders", label: "Purchase Orders", icon: ClipboardList },
      { to: "/goods-receiving", label: "Goods Receiving", icon: PackageSearch },
    ],
  },
  {
    title: "Inventory",
    items: [
      { to: "/inventory", label: "Inventory", icon: Boxes },
      { to: "/stock-movements", label: "Stock Movements", icon: BarChart3 },
    ],
  },
  {
    title: "Finance",
    items: [
      { to: "/expenses", label: "Expenses", icon: Wallet },
      { to: "/reports", label: "Reports", icon: BarChart3 },
    ],
  },
  {
    title: "System",
    items: [{ to: "/settings", label: "Users & Settings", icon: Settings }],
  },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  // Live low-stock alert count for the Inventory nav badge. The backend
  // summary is unfiltered/global, so this is a single lightweight query.
  const { data: inventorySummary } = useInventorySummary();
  const lowStockCount = inventorySummary?.low_stock_count ?? 0;

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 items-center gap-2.5 border-b border-sidebar-border px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sidebar-primary">
          <Hammer className="h-5 w-5 text-sidebar-primary-foreground" aria-hidden="true" />
        </div>
        <div className="leading-tight">
          <p className="text-sm font-bold text-white">TrueERP</p>
          <p className="text-[11px] text-sidebar-foreground/70">Hardware Store</p>
        </div>
      </div>

      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        <ul className="space-y-5">
          {navSections.map((section) => (
            <li key={section.title}>
              <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/50">
                {section.title}
              </p>
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const isInventory = item.to === "/inventory";
                  const badge =
                    isInventory && lowStockCount > 0
                      ? String(lowStockCount)
                      : item.badge;
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        onClick={onNavigate}
                        className={({ isActive }) =>
                          cn(
                            "group flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                            isActive
                              ? "bg-sidebar-primary text-sidebar-primary-foreground"
                              : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                          )
                        }
                      >
                        <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{item.label}</span>
                        {badge && (
                          <span
                            className={cn(
                              "ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold",
                              isInventory
                                ? "bg-warning text-warning-foreground"
                                : "border border-sidebar-border text-sidebar-foreground/60",
                            )}
                            title={
                              isInventory
                                ? `${lowStockCount} item${lowStockCount === 1 ? "" : "s"} at or below reorder point`
                                : undefined
                            }
                            aria-label={
                              isInventory
                                ? `${lowStockCount} items low on stock`
                                : undefined
                            }
                          >
                            {badge}
                          </span>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      </nav>

      <div className="border-t border-sidebar-border p-4">
        <div className="rounded-lg bg-sidebar-accent p-3 text-xs">
          <p className="font-semibold text-sidebar-accent-foreground">BuildPro Hardware S.r.l.</p>
          <p className="mt-0.5 text-sidebar-foreground/70">Viale dell'Artigianato 12, Brescia</p>
        </div>
      </div>
    </div>
  );
}