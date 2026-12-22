/**
 * SupplierDetail — full supplier record from the live backend.
 *
 * Loads a single supplier via /api/my/v1/suppliers/:id and renders identity,
 * commercial terms, contacts, addresses, purchasing stats, recent purchase
 * orders, goods receipts and the product associations derived from PO lines.
 * Supports editing and archiving/restoring.
 */

import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  Archive,
  ArrowLeft,
  Building2,
  CalendarClock,
  Mail,
  MapPin,
  Package,
  Pencil,
  Phone,
  RotateCcw,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { PartnerFormDialog } from "@/components/shared/PartnerFormDialog";
import { StatCard } from "@/components/shared/StatCard";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { useArchiveSupplier, useSupplier, useUpdateSupplier } from "@/hooks/usePartners";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";

export default function SupplierDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const supplierId = Number(id);
  const validId = Number.isFinite(supplierId) && supplierId > 0 ? supplierId : undefined;

  const supplierQuery = useSupplier(validId);
  const updateSupplier = useUpdateSupplier();
  const archiveSupplier = useArchiveSupplier();

  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const supplier = supplierQuery.data;

  if (validId === undefined) {
    return <NotFound onBack={() => navigate("/suppliers")} />;
  }

  if (supplierQuery.isPending) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-48 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (supplierQuery.isError || !supplier) {
    const message =
      supplierQuery.error instanceof Error ? supplierQuery.error.message : "";
    if (/not found/i.test(message)) {
      return <NotFound onBack={() => navigate("/suppliers")} />;
    }
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
        <p className="font-medium text-destructive">Failed to load supplier</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {message || "Unexpected error."}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" onClick={() => supplierQuery.refetch()}>
            Retry
          </Button>
          <Button variant="ghost" onClick={() => navigate("/suppliers")}>
            Back to suppliers
          </Button>
        </div>
      </div>
    );
  }

  const handleRestore = () => {
    updateSupplier.mutate(
      { id: supplier.id, restore: true },
      {
        onSuccess: () => toast.success(`${supplier.name} restored`),
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Restore failed"),
      },
    );
  };

  const handleArchive = () => {
    archiveSupplier.mutate(supplier.id, {
      onSuccess: () => {
        toast.success(`${supplier.name} archived`);
        setArchiveOpen(false);
      },
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Archive failed"),
    });
  };

  const stats = supplier.stats;

  return (
    <div className="space-y-6">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => navigate(-1)}
        className="-ml-2"
      >
        <ArrowLeft /> Back
      </Button>

      <PageHeader
        title={supplier.name}
        description={`${supplier.code}${supplier.vat_number ? ` · VAT ${supplier.vat_number}` : ""}`}
        actions={
          <div className="flex items-center gap-2">
            {supplier.is_archived ? (
              <Button
                variant="outline"
                onClick={handleRestore}
                disabled={updateSupplier.isPending}
              >
                <RotateCcw /> Restore
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => setArchiveOpen(true)}
                disabled={!supplier.is_active}
              >
                <Archive /> Archive
              </Button>
            )}
            <Button onClick={() => setEditOpen(true)}>
              <Pencil /> Edit supplier
            </Button>
          </div>
        }
      />

      {supplier.is_archived && (
        <div className="rounded-lg border border-muted bg-muted/50 p-4 text-sm text-muted-foreground">
          This supplier is archived and hidden from active lists. Restore them to
          edit or order from them again.
        </div>
      )}

      {/* Purchasing stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total purchased"
          value={formatCurrency(stats.total_purchased)}
          icon={Wallet}
          tone="default"
        />
        <StatCard
          label="Purchase orders"
          value={formatNumber(stats.po_count)}
          icon={ShoppingCart}
          tone="info"
        />
        <StatCard
          label="Open POs"
          value={formatNumber(stats.open_pos)}
          icon={Truck}
          tone={stats.open_pos > 0 ? "warning" : "default"}
        />
        <StatCard
          label="Products supplied"
          value={formatNumber(stats.product_count)}
          icon={Package}
          tone="success"
        />
      </div>

      {/* Identity / terms / status */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Contact
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {supplier.email ? (
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <a href={`mailto:${supplier.email}`} className="truncate hover:underline">
                  {supplier.email}
                </a>
              </p>
            ) : (
              <p className="text-muted-foreground">No email on file.</p>
            )}
            {supplier.phone ? (
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <a href={`tel:${supplier.phone}`} className="hover:underline">
                  {supplier.phone}
                </a>
              </p>
            ) : (
              <p className="text-muted-foreground">No phone on file.</p>
            )}
            {supplier.vat_number && (
              <p className="flex items-center gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="font-mono text-xs">{supplier.vat_number}</span>
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Commercial terms
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Payment terms</span>
              <span className="font-medium">{supplier.payment_terms || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Lead time</span>
              <span className="font-medium tabular-nums">
                {supplier.lead_time_days != null ? `${supplier.lead_time_days} days` : "—"}
              </span>
            </div>
            <Separator />
            <div className="flex justify-between">
              <span className="text-muted-foreground">Supplier since</span>
              <span className="font-medium">{formatDate(supplier.created_at)}</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">State</span>
              {supplier.is_archived ? (
                <Badge variant="muted">Archived</Badge>
              ) : supplier.is_active ? (
                <Badge variant="success">Active</Badge>
              ) : (
                <Badge variant="muted">Inactive</Badge>
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Open POs</span>
              <span className="font-semibold tabular-nums">{stats.open_pos}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Products</span>
              <span className="font-semibold tabular-nums">{stats.product_count}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Contacts */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Contacts
          </CardTitle>
        </CardHeader>
        <CardContent>
          {supplier.contacts.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No contacts recorded for this supplier.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {supplier.contacts.map((contact, index) => (
                <li
                  key={contact.id ?? index}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5"
                >
                  <span className="font-medium">{contact.name}</span>
                  {contact.is_primary && <Badge variant="info">Primary</Badge>}
                  {contact.role && (
                    <span className="text-muted-foreground">{contact.role}</span>
                  )}
                  <span className="ml-auto flex items-center gap-3 text-muted-foreground">
                    {contact.email && <span>{contact.email}</span>}
                    {contact.phone && <span>{contact.phone}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Addresses */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Addresses
          </CardTitle>
        </CardHeader>
        <CardContent>
          {supplier.addresses.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No addresses recorded for this supplier.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {supplier.addresses.map((address, index) => (
                <div key={address.id ?? index} className="rounded-md border p-3 text-sm">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="capitalize">
                      {address.address_type}
                    </Badge>
                    {address.is_primary && <Badge variant="info">Primary</Badge>}
                  </div>
                  <p className="mt-2 font-medium">{address.line1}</p>
                  {address.line2 && (
                    <p className="text-muted-foreground">{address.line2}</p>
                  )}
                  <p className="text-muted-foreground">
                    {address.postal_code} {address.city}, {address.country}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent purchase orders */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShoppingCart className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Recent purchase orders
          </CardTitle>
        </CardHeader>
        <CardContent>
          {supplier.recent_pos.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No purchase orders recorded for this supplier yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>PO</TableHead>
                  <TableHead>Ordered</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {supplier.recent_pos.map((po) => (
                  <TableRow key={po.id}>
                    <TableCell className="font-mono text-xs font-medium">
                      {po.number}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(po.ordered_at)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {po.expected_date ? formatDate(po.expected_date) : "—"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={po.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(po.item_count)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatCurrency(po.total)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Goods receipts */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Goods receipts
          </CardTitle>
        </CardHeader>
        <CardContent>
          {supplier.receipts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No goods receipts recorded for this supplier yet.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {supplier.receipts.map((receipt) => (
                <li key={receipt.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <span className="font-mono text-xs font-medium">{receipt.number}</span>
                  <StatusBadge status={receipt.status} />
                  <span className="text-muted-foreground">
                    {formatDate(receipt.received_at)}
                  </span>
                  {receipt.note && (
                    <span className="ml-auto max-w-[50%] truncate text-muted-foreground">
                      {receipt.note}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Product associations */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Package className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Products supplied
          </CardTitle>
        </CardHeader>
        <CardContent>
          {supplier.products.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No products linked to this supplier through purchase orders yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>SKU</TableHead>
                  <TableHead className="text-right">Times ordered</TableHead>
                  <TableHead className="text-right">Qty ordered</TableHead>
                  <TableHead className="text-right">Qty received</TableHead>
                  <TableHead className="text-right">Latest unit cost</TableHead>
                  <TableHead>Last ordered</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {supplier.products.map((product) => (
                  <TableRow key={product.variant_id}>
                    <TableCell>
                      <Link
                        to={`/products/${product.product_id}`}
                        className="font-medium hover:underline"
                      >
                        {product.product_name}
                      </Link>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{product.sku}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(product.times_ordered)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(product.total_qty_ordered)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(product.total_qty_received)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCurrency(product.latest_unit_cost)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {product.last_ordered_at
                        ? formatDate(product.last_ordered_at)
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <PartnerFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        kind="supplier"
        partnerId={supplier.id}
      />

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="Archive supplier?"
        description={`${supplier.name} will be archived and hidden from active lists. You can restore them at any time.`}
        confirmLabel="Archive"
        destructive
        busy={archiveSupplier.isPending}
        onConfirm={handleArchive}
      />
    </div>
  );
}

function NotFound({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <Users className="h-12 w-12 text-muted-foreground/40" aria-hidden="true" />
      <h1 className="mt-4 text-xl font-semibold">Supplier not found</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        This supplier may have been removed or the link is invalid.
      </p>
      <Button asChild className="mt-6" variant="outline">
        <Link to="/suppliers">Back to suppliers</Link>
      </Button>
      <Button className="mt-2" variant="ghost" onClick={onBack}>
        Go back
      </Button>
    </div>
  );
}