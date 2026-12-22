/**
 * Brands — brand management backed by /api/my/v1/brands.
 *
 * Lists brands with product counts, and supports create, edit and archive
 * (soft delete) through the brand CRUD action. Data is read from
 * PostgreSQL; the mock catalog is no longer used.
 */

import { useState } from "react";
import { Loader2, Pencil, Plus, Archive } from "lucide-react";
import { toast } from "sonner";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import {
  useArchiveBrand,
  useBrands,
  useCreateBrand,
  useUpdateBrand,
} from "@/hooks/useCatalog";
import { Badge } from "@/components/ui/badge";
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
import { Skeleton } from "@/components/ui/skeleton";
import type { ApiBrand } from "@/lib/api";
import { formatNumber } from "@/lib/format";

export default function Brands() {
  const [includeInactive, setIncludeInactive] = useState(true);
  const brandsQuery = useBrands({ include_inactive: includeInactive });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ApiBrand | null>(null);

  const brands = brandsQuery.data?.items ?? [];

  const columns: Column<ApiBrand>[] = [
    {
      key: "name",
      header: "Brand",
      render: (b) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-muted text-sm font-bold">
            {b.name.charAt(0)}
          </span>
          <div>
            <span className="font-medium">{b.name}</span>
            {!b.is_active && (
              <Badge variant="muted" className="ml-2">
                Archived
              </Badge>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "country",
      header: "Country",
      render: (b) =>
        b.country ?? <span className="text-muted-foreground/50">—</span>,
    },
    {
      key: "products",
      header: "Products",
      render: (b) => (
        <span className="tabular-nums">{formatNumber(b.product_count)}</span>
      ),
    },
    {
      key: "website",
      header: "Website",
      render: (b) =>
        b.website ? (
          <a
            href={b.website}
            target="_blank"
            rel="noreferrer"
            className="text-sm text-primary hover:underline"
          >
            {b.website}
          </a>
        ) : (
          <span className="text-sm text-muted-foreground/50">—</span>
        ),
    },
    {
      key: "actions",
      header: "",
      className: "w-24 text-right",
      render: (b) => (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Edit ${b.name}`}
          onClick={() => {
            setEditing(b);
            setDialogOpen(true);
          }}
        >
          <Pencil /> Edit
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Brands"
        description={
          brandsQuery.isPending
            ? "Loading brands…"
            : `${formatNumber(brandsQuery.data?.total ?? 0)} brands supplied to the store`
        }
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <Plus /> New brand
          </Button>
        }
      />

      <label
        htmlFor="brands-include-inactive"
        className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground"
      >
        <input
          id="brands-include-inactive"
          name="include_inactive"
          type="checkbox"
          checked={includeInactive}
          onChange={(e) => setIncludeInactive(e.target.checked)}
          className="h-4 w-4 rounded border-input accent-primary"
        />
        Show archived brands
      </label>

      {brandsQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="font-medium text-destructive">Failed to load brands</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {brandsQuery.error instanceof Error
              ? brandsQuery.error.message
              : "Unexpected error."}
          </p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => brandsQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : brandsQuery.isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : (
        <DataTable
          columns={columns}
          rows={brands}
          rowKey={(b) => String(b.id)}
          searchPlaceholder="Search brands…"
          searchValue={(b) => `${b.name} ${b.country ?? ""}`}
          pageSize={12}
          emptyTitle="No brands yet"
          emptyDescription="Create the first brand to group products by manufacturer."
        />
      )}

      <BrandDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        brand={editing}
      />
    </div>
  );
}

function BrandDialog({
  open,
  onOpenChange,
  brand,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brand: ApiBrand | null;
}) {
  const editing = !!brand;
  const createBrand = useCreateBrand();
  const updateBrand = useUpdateBrand();
  const archiveBrand = useArchiveBrand();

  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [website, setWebsite] = useState("");
  const [hydrated, setHydrated] = useState(false);

  if (open && !hydrated) {
    setName(brand?.name ?? "");
    setCountry(brand?.country ?? "");
    setWebsite(brand?.website ?? "");
    setHydrated(true);
  }
  if (!open && hydrated) setHydrated(false);

  const submit = () => {
    if (!name.trim()) {
      toast.error("Brand name is required");
      return;
    }
    if (editing && brand) {
      updateBrand.mutate(
        {
          id: brand.id,
          name: name.trim(),
          country: country.trim() || null,
          website: website.trim() || null,
        },
        {
          onSuccess: () => {
            toast.success("Brand updated");
            onOpenChange(false);
          },
          onError: (error) =>
            toast.error(error instanceof Error ? error.message : "Update failed"),
        },
      );
    } else {
      createBrand.mutate(
        {
          name: name.trim(),
          country: country.trim() || undefined,
          website: website.trim() || undefined,
        },
        {
          onSuccess: () => {
            toast.success("Brand created");
            onOpenChange(false);
          },
          onError: (error) =>
            toast.error(error instanceof Error ? error.message : "Create failed"),
        },
      );
    }
  };

  const archive = () => {
    if (!brand) return;
    archiveBrand.mutate(brand.id, {
      onSuccess: () => {
        toast.success("Brand archived");
        onOpenChange(false);
      },
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Archive failed"),
    });
  };

  const busy = createBrand.isPending || updateBrand.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit brand" : "New brand"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Update the brand master data. Archiving hides it from new product forms."
              : "Add a manufacturer or supplier brand to the catalog."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="brand-name">Name *</Label>
            <Input
              id="brand-name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Bosch"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="brand-country">Country</Label>
            <Input
              id="brand-country"
              name="country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder="e.g. DE"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="brand-website">Website</Label>
            <Input
              id="brand-website"
              name="website"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://…"
            />
          </div>
        </div>
        <DialogFooter className="sm:justify-between">
          {editing && brand?.is_active !== false ? (
            <Button
              variant="ghost"
              className="text-destructive"
              disabled={archiveBrand.isPending}
              onClick={archive}
            >
              {archiveBrand.isPending ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Archive />
              )}
              Archive
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={busy || !name.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {editing ? "Save changes" : "Create brand"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}