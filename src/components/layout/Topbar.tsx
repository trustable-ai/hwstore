/**
 * Topbar — global search (cmdk) + account menu.
 *
 * Product entries come from /api/my/v1/products (no mock catalog). When the
 * typed query looks like a barcode (8–14 digits), a "Look up barcode" entry
 * appears: selecting it resolves the code through /api/my/v1/barcodes?code=
 * (barcodes and alternative product codes) and opens the matching product.
 * This is also the keyboard-wedge path: a scanner typing into the open
 * palette and pressing Enter lands on this entry.
 */

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  Command,
  LogOut,
  Menu,
  ScanBarcode,
  Search,
  Settings,
  UserRound,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "cmdk";
import { toast } from "sonner";

import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useProducts } from "@/hooks/useCatalog";
import { useCustomerOptions } from "@/hooks/usePartners";
import { api } from "@/lib/api";

const BARCODE_RE = /^\d{8,14}$/;

interface SearchEntry {
  id: string;
  label: string;
  hint: string;
  to: string;
  group: string;
  /** Custom selection handler (used by the barcode lookup entry). */
  action?: () => void | Promise<void>;
}

export function Topbar({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const productsQuery = useProducts({ per_page: 50, sort: "name" });
  const customerOptions = useCustomerOptions();

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  const close = () => {
    setOpen(false);
    setSearch("");
  };

  const lookupBarcode = async (code: string) => {
    try {
      const result = await api.barcodes.lookup(code);
      navigate(`/products/${result.product_id}`);
      close();
      toast.success(`Found ${result.product_name}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : `No product for code ${code}`,
      );
    }
  };

  const entries: SearchEntry[] = [];

  const trimmed = search.trim();
  if (BARCODE_RE.test(trimmed)) {
    entries.push({
      id: "barcode-lookup",
      label: `Look up barcode ${trimmed}`,
      hint: "Resolve barcode or alternative code → open product",
      to: "",
      group: "Barcodes",
      action: () => lookupBarcode(trimmed),
    });
  }

  entries.push(
    ...(productsQuery.data?.items ?? []).map((p) => ({
      id: String(p.id),
      label: p.name,
      hint: `${p.variant?.sku ?? ""}${p.barcode ? ` · ${p.barcode}` : ""}`,
      to: `/products/${p.id}`,
      group: "Products",
    })),
  );

  entries.push(
    ...(customerOptions.data?.items ?? []).map((c) => ({
      id: String(c.id),
      label: c.name,
      hint: c.code,
      to: `/customers/${c.id}`,
      group: "Customers",
    })),
  );

  const groups = ["Barcodes", "Products", "Customers"];

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:px-6">
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          onClick={onOpenSidebar}
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </Button>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-10 flex-1 items-center gap-2 rounded-md border bg-muted/50 px-3 text-sm text-muted-foreground transition-colors hover:bg-muted sm:max-w-md"
          aria-label="Open global search"
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">
            Search products, customers, or scan a barcode…
          </span>
          <kbd className="ml-auto hidden items-center gap-0.5 rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium sm:inline-flex">
            <Command className="h-3 w-3" /> K
          </kbd>
        </button>

        <div className="ml-auto flex items-center gap-2">
          <Badge variant="muted" className="hidden md:inline-flex">
            Store open · until 19:00
          </Badge>

          <Button
            variant="ghost"
            size="icon"
            className="relative"
            aria-label="Notifications"
          >
            <Bell className="h-5 w-5" />
            <span
              className="absolute right-2 top-2 h-2 w-2 rounded-full bg-destructive"
              aria-hidden="true"
            />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="h-10 gap-2 px-2"
                aria-label="Account menu"
              >
                <Avatar className="h-8 w-8 text-xs">MV</Avatar>
                <span className="hidden text-sm font-medium sm:inline">
                  Marco Verdi
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>
                <p className="text-sm font-semibold">Marco Verdi</p>
                <p className="text-xs font-normal text-muted-foreground">
                  Store administrator
                </p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate("/settings")}>
                <UserRound /> Profile
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate("/settings")}>
                <Settings /> Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive">
                <LogOut /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput
          placeholder="Search products, customers, or scan a barcode…"
          value={search}
          onValueChange={setSearch}
        />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          {groups.map((group) => {
            const groupEntries = entries
              .filter((e) => e.group === group)
              .slice(0, 6);
            if (groupEntries.length === 0) return null;
            return (
              <CommandGroup key={group} heading={group}>
                {groupEntries.map((entry) => (
                  <CommandItem
                    key={entry.id}
                    value={`${entry.label} ${entry.hint}`}
                    onSelect={() => {
                      if (entry.action) {
                        void entry.action();
                      } else {
                        navigate(entry.to);
                        close();
                      }
                    }}
                  >
                    {group === "Barcodes" ? (
                      <ScanBarcode className="h-4 w-4" aria-hidden="true" />
                    ) : null}
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate text-sm">{entry.label}</span>
                      <span className="truncate font-mono text-xs text-muted-foreground">
                        {entry.hint}
                      </span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            );
          })}
        </CommandList>
      </CommandDialog>
    </>
  );
}