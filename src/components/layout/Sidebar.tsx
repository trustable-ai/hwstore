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
          <a
            href="https://github.com/trustable-ai/truerp-templates/blob/main/HardwareStore.md"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded text-sm font-bold text-white underline underline-offset-2 transition-colors hover:text-sidebar-primary-foreground/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-primary"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              className="h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            >
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
            TrueERP
          </a>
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