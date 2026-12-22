/**
 * CustomerDetail — full customer record from the live backend.
 *
 * Loads a single customer via /api/my/v1/customers/:id and renders identity,
 * credit/account, contacts, addresses, lifetime stats and purchase history
 * (recent sales). Supports editing and archiving/restoring.
 */

import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  Archive,
  ArrowLeft,
  Building2,
  Mail,
  MapPin,
  Pencil,
  Phone,
  ReceiptText,
  RotateCcw,
  Undo2,
  UserRound,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { PartnerFormDialog } from "@/components/shared/PartnerFormDialog";
import { StatCard } from "@/components/shared/StatCard";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { useArchiveCustomer, useCustomer, useUpdateCustomer } from "@/hooks/usePartners";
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

const typeLabel: Record<string, string> = {
  retail: "Retail",
  trade: "Trade",
  contractor: "Contractor",
};

export default function CustomerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const customerId = Number(id);
  const validId = Number.isFinite(customerId) && customerId > 0 ? customerId : undefined;

  const customerQuery = useCustomer(validId);
  const updateCustomer = useUpdateCustomer();
  const archiveCustomer = useArchiveCustomer();

  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const customer = customerQuery.data;

  if (validId === undefined) {
    return <NotFound onBack={() => navigate("/customers")} />;
  }

  if (customerQuery.isPending) {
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

  if (customerQuery.isError || !customer) {
    const message =
      customerQuery.error instanceof Error ? customerQuery.error.message : "";
    if (/not found/i.test(message)) {
      return <NotFound onBack={() => navigate("/customers")} />;
    }
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
        <p className="font-medium text-destructive">Failed to load customer</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {message || "Unexpected error."}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" onClick={() => customerQuery.refetch()}>
            Retry
          </Button>
          <Button variant="ghost" onClick={() => navigate("/customers")}>
            Back to customers
          </Button>
        </div>
      </div>
    );
  }

  const handleRestore = () => {
    updateCustomer.mutate(
      { id: customer.id, restore: true },
      {
        onSuccess: () => toast.success(`${customer.name} restored`),
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : "Restore failed"),
      },
    );
  };

  const handleArchive = () => {
    archiveCustomer.mutate(customer.id, {
      onSuccess: () => {
        toast.success(`${customer.name} archived`);
        setArchiveOpen(false);
      },
      onError: (error) =>
        toast.error(error instanceof Error ? error.message : "Archive failed"),
    });
  };

  const stats = customer.stats;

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
        title={customer.name}
        description={`${customer.code} · ${typeLabel[customer.customer_type] ?? customer.customer_type} customer${
          customer.vat_number ? ` · VAT ${customer.vat_number}` : ""
        }`}
        actions={
          <div className="flex items-center gap-2">
            {customer.is_archived ? (
              <Button
                variant="outline"
                onClick={handleRestore}
                disabled={updateCustomer.isPending}
              >
                <RotateCcw /> Restore
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => setArchiveOpen(true)}
                disabled={!customer.is_active}
              >
                <Archive /> Archive
              </Button>
            )}
            <Button onClick={() => setEditOpen(true)}>
              <Pencil /> Edit customer
            </Button>
          </div>
        }
      />

      {customer.is_archived && (
        <div className="rounded-lg border border-muted bg-muted/50 p-4 text-sm text-muted-foreground">
          This customer is archived and hidden from active lists. Restore them to
          edit or sell to them again.
        </div>
      )}

      {/* Lifetime stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Lifetime spend"
          value={formatCurrency(stats.total_spent)}
          icon={Wallet}
          tone="default"
        />
        <StatCard
          label="Orders"
          value={formatNumber(stats.sales_count)}
          icon={ReceiptText}
          tone="info"
        />
        <StatCard
          label="Returns"
          value={formatNumber(stats.returns_count)}
          delta={stats.returns_total > 0 ? `-${formatCurrency(stats.returns_total)}` : undefined}
          deltaLabel="refunded"
          icon={Undo2}
          tone={stats.returns_count > 0 ? "warning" : "default"}
        />
        <StatCard
          label="Available credit"
          value={formatCurrency(customer.available_credit)}
          icon={Wallet}
          tone={customer.available_credit < 0 ? "destructive" : "success"}
        />
      </div>

      {/* Identity / account / status */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Contact
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {customer.email ? (
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <a href={`mailto:${customer.email}`} className="truncate hover:underline">
                  {customer.email}
                </a>
              </p>
            ) : (
              <p className="text-muted-foreground">No email on file.</p>
            )}
            {customer.phone ? (
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <a href={`tel:${customer.phone}`} className="hover:underline">
                  {customer.phone}
                </a>
              </p>
            ) : (
              <p className="text-muted-foreground">No phone on file.</p>
            )}
            {customer.vat_number && (
              <p className="flex items-center gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="font-mono text-xs">{customer.vat_number}</span>
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Account
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Credit limit</span>
              <span className="font-medium tabular-nums">
                {customer.credit_limit > 0 ? formatCurrency(customer.credit_limit) : "—"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Outstanding balance</span>
              <span
                className={`font-semibold tabular-nums ${
                  customer.balance > 0 ? "text-warning" : ""
                }`}
              >
                {formatCurrency(customer.balance)}
              </span>
            </div>
            <Separator />
            <div className="flex justify-between">
              <span className="text-muted-foreground">Available credit</span>
              <span
                className={`font-semibold tabular-nums ${
                  customer.available_credit < 0 ? "text-destructive" : "text-success"
                }`}
              >
                {formatCurrency(customer.available_credit)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Default VAT</span>
              <span className="tabular-nums">{customer.tax_rate_default}%</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Type</span>
              <StatusBadge status={customer.customer_type} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">State</span>
              {customer.is_archived ? (
                <Badge variant="muted">Archived</Badge>
              ) : customer.is_active ? (
                <Badge variant="success">Active</Badge>
              ) : (
                <Badge variant="muted">Inactive</Badge>
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Customer since</span>
              <span className="font-medium">{formatDate(customer.created_at)}</span>
            </div>
            {customer.balance > 0 && !customer.is_archived && (
              <div className="rounded-md bg-warning/10 p-3 text-xs text-warning">
                Outstanding balance of {formatCurrency(customer.balance)} — review
                before extending more credit.
              </div>
            )}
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
          {customer.contacts.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No contacts recorded for this customer.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {customer.contacts.map((contact, index) => (
                <li key={contact.id ?? index} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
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
          {customer.addresses.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No addresses recorded for this customer.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {customer.addresses.map((address, index) => (
                <div key={address.id ?? index} className="rounded-md border p-3 text-sm">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="capitalize">
                      {address.address_type}
                    </Badge>
                    {address.is_primary && <Badge variant="info">Primary</Badge>}
                  </div>
                  <p className="mt-2 font-medium">{address.line1}</p>
                  {address.line2 && <p className="text-muted-foreground">{address.line2}</p>}
                  <p className="text-muted-foreground">
                    {address.postal_code} {address.city}, {address.country}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Purchase history */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ReceiptText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Purchase history
          </CardTitle>
        </CardHeader>
        <CardContent>
          {customer.recent_sales.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No sales recorded for this customer yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Sale</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {customer.recent_sales.map((sale) => (
                  <TableRow key={sale.id}>
                    <TableCell className="font-mono text-xs font-medium">
                      {sale.number}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(sale.sold_at)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={sale.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(sale.item_count)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatCurrency(sale.total)}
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
        kind="customer"
        partnerId={customer.id}
      />

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="Archive customer?"
        description={`${customer.name} will be archived and hidden from active lists. You can restore them at any time.`}
        confirmLabel="Archive"
        destructive
        busy={archiveCustomer.isPending}
        onConfirm={handleArchive}
      />
    </div>
  );
}

function NotFound({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <Users className="h-12 w-12 text-muted-foreground/40" aria-hidden="true" />
      <h1 className="mt-4 text-xl font-semibold">Customer not found</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        This customer may have been removed or the link is invalid.
      </p>
      <Button asChild className="mt-6" variant="outline">
        <Link to="/customers">Back to customers</Link>
      </Button>
      <Button className="mt-2" variant="ghost" onClick={onBack}>
        Go back
      </Button>
    </div>
  );
}