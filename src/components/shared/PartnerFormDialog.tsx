/**
 * PartnerFormDialog — create/edit a customer or a supplier.
 *
 * One dialog serves both partner kinds via the `kind` prop. It covers the
 * full v1/customers and v1/suppliers surface: core identity fields, kind
 * specific fields (customer type / credit / VAT vs payment terms / lead
 * time), notes, active flag, plus nested contacts and addresses.
 *
 * Client-side validation mirrors the server rules (see
 * packages/v1/customers/customers.py `_validate_fields`) so mistakes surface
 * before the request; the server remains authoritative.
 */

import { useEffect, useMemo, useState } from "react";
import { Plus, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  useCreateCustomer,
  useCreateSupplier,
  useCustomer,
  useSupplier,
  useUpdateCustomer,
  useUpdateSupplier,
} from "@/hooks/usePartners";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type AddressType,
  type CustomerInput,
  type CustomerType,
  type SupplierInput,
} from "@/lib/api";
import { cn } from "@/lib/utils";

export type PartnerKind = "customer" | "supplier";

interface FormState {
  name: string;
  code: string;
  customer_type: string;
  email: string;
  phone: string;
  vat_number: string;
  credit_limit: string;
  balance: string;
  tax_rate_default: string;
  payment_terms: string;
  lead_time_days: string;
  notes: string;
  is_active: boolean;
}

interface ContactRow {
  name: string;
  role: string;
  email: string;
  phone: string;
  is_primary: boolean;
}

interface AddressRow {
  address_type: string;
  line1: string;
  line2: string;
  city: string;
  postal_code: string;
  country: string;
  is_primary: boolean;
}

const EMPTY_FORM: FormState = {
  name: "",
  code: "",
  customer_type: "retail",
  email: "",
  phone: "",
  vat_number: "",
  credit_limit: "",
  balance: "",
  tax_rate_default: "22",
  payment_terms: "",
  lead_time_days: "",
  notes: "",
  is_active: true,
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CODE_RE = /^[A-Za-z0-9_-]{2,32}$/;
const CUSTOMER_TYPES = ["retail", "trade", "contractor"];
const ADDRESS_TYPES: AddressType[] = ["billing", "shipping", "physical", "legal"];

interface PartnerFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: PartnerKind;
  /** When set the dialog edits this partner instead of creating. */
  partnerId?: number | null;
  onSaved?: (id: number) => void;
}

export function PartnerFormDialog({
  open,
  onOpenChange,
  kind,
  partnerId,
  onSaved,
}: PartnerFormDialogProps) {
  const editing = !!partnerId;
  const customerQuery = useCustomer(kind === "customer" ? partnerId : undefined);
  const supplierQuery = useSupplier(kind === "supplier" ? partnerId : undefined);
  const detailQuery = kind === "customer" ? customerQuery : supplierQuery;

  const createCustomer = useCreateCustomer();
  const updateCustomer = useUpdateCustomer();
  const createSupplier = useCreateSupplier();
  const updateSupplier = useUpdateSupplier();

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [addresses, setAddresses] = useState<AddressRow[]>([]);

  // Reset the form whenever the dialog opens or the target partner changes.
  useEffect(() => {
    if (!open) return;
    setForm(EMPTY_FORM);
    setContacts([]);
    setAddresses([]);
  }, [open, partnerId, kind]);

  // Hydrate from the fetched detail while editing (guard on id to avoid
  // hydrating a stale cached record from a previously edited partner).
  useEffect(() => {
    if (!open || !partnerId) return;
    if (kind === "customer") {
      const d = customerQuery.data;
      if (!d || d.id !== partnerId) return;
      setForm({
        name: d.name,
        code: d.code,
        customer_type: d.customer_type,
        email: d.email ?? "",
        phone: d.phone ?? "",
        vat_number: d.vat_number ?? "",
        credit_limit: d.credit_limit != null ? String(d.credit_limit) : "",
        balance: d.balance != null ? String(d.balance) : "",
        tax_rate_default:
          d.tax_rate_default != null ? String(d.tax_rate_default) : "22",
        payment_terms: "",
        lead_time_days: "",
        notes: d.notes ?? "",
        is_active: d.is_active,
      });
      setContacts(
        (d.contacts ?? []).map((c) => ({
          name: c.name,
          role: c.role ?? "",
          email: c.email ?? "",
          phone: c.phone ?? "",
          is_primary: c.is_primary,
        })),
      );
      setAddresses(
        (d.addresses ?? []).map((a) => ({
          address_type: a.address_type,
          line1: a.line1,
          line2: a.line2 ?? "",
          city: a.city,
          postal_code: a.postal_code,
          country: a.country ?? "IT",
          is_primary: a.is_primary,
        })),
      );
    } else {
      const d = supplierQuery.data;
      if (!d || d.id !== partnerId) return;
      setForm({
        name: d.name,
        code: d.code,
        customer_type: "retail",
        email: d.email ?? "",
        phone: d.phone ?? "",
        vat_number: d.vat_number ?? "",
        credit_limit: "",
        balance: "",
        tax_rate_default: "22",
        payment_terms: d.payment_terms ?? "",
        lead_time_days:
          d.lead_time_days != null ? String(d.lead_time_days) : "",
        notes: d.notes ?? "",
        is_active: d.is_active,
      });
      setContacts(
        (d.contacts ?? []).map((c) => ({
          name: c.name,
          role: c.role ?? "",
          email: c.email ?? "",
          phone: c.phone ?? "",
          is_primary: c.is_primary,
        })),
      );
      setAddresses(
        (d.addresses ?? []).map((a) => ({
          address_type: a.address_type,
          line1: a.line1,
          line2: a.line2 ?? "",
          city: a.city,
          postal_code: a.postal_code,
          country: a.country ?? "IT",
          is_primary: a.is_primary,
        })),
      );
    }
  }, [open, partnerId, kind, customerQuery.data, supplierQuery.data]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const num = (value: string): number | undefined => {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  // The backend keeps a single primary contact/address, so the UI toggle is
  // exclusive: activating one row clears the flag on every other row.
  const toggleContactPrimary = (index: number) => {
    setContacts((prev) => {
      const nextValue = !prev[index].is_primary;
      return prev.map((row, i) => ({
        ...row,
        is_primary: nextValue && i === index,
      }));
    });
  };

  const toggleAddressPrimary = (index: number) => {
    setAddresses((prev) => {
      const nextValue = !prev[index].is_primary;
      return prev.map((row, i) => ({
        ...row,
        is_primary: nextValue && i === index,
      }));
    });
  };

  const clientError = useMemo(() => {
    if (!form.name.trim()) return "Name is required.";
    if (form.name.trim().length > 200) return "Name is too long (max 200).";
    if (form.code.trim() && !CODE_RE.test(form.code.trim()))
      return "Code must be 2-32 letters, digits, dashes or underscores.";
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim()))
      return "Email is not valid.";
    if (form.phone.trim().length > 32) return "Phone is too long (max 32).";
    if (form.vat_number.trim().length > 32)
      return "VAT number is too long (max 32).";
    if (form.notes.trim().length > 2000)
      return "Notes are too long (max 2000).";

    if (kind === "customer") {
      if (!CUSTOMER_TYPES.includes(form.customer_type))
        return "Customer type must be retail, trade or contractor.";
      const cl = num(form.credit_limit);
      if (form.credit_limit.trim() && cl == null)
        return "Credit limit must be a number.";
      if (cl != null && cl < 0) return "Credit limit must be >= 0.";
      const bal = num(form.balance);
      if (form.balance.trim() && bal == null) return "Balance must be a number.";
      const tax = num(form.tax_rate_default);
      if (form.tax_rate_default.trim() && tax == null)
        return "VAT rate must be a number.";
      if (tax != null && (tax < 0 || tax > 100))
        return "VAT rate must be between 0 and 100.";
    } else {
      if (form.payment_terms.trim().length > 100)
        return "Payment terms are too long (max 100).";
      if (form.lead_time_days.trim()) {
        const lead = Number(form.lead_time_days);
        if (!Number.isInteger(lead) || lead < 0)
          return "Lead time must be a whole number of days >= 0.";
      }
    }

    for (const c of contacts) {
      if (!c.name.trim()) return "Each contact needs a name.";
      if (c.name.trim().length > 200)
        return "Contact name is too long (max 200).";
      if (c.role.trim().length > 100)
        return "Contact role is too long (max 100).";
      if (c.email.trim() && !EMAIL_RE.test(c.email.trim()))
        return "Contact email is not valid.";
      if (c.phone.trim().length > 32)
        return "Contact phone is too long (max 32).";
    }

    for (const a of addresses) {
      if (!ADDRESS_TYPES.includes(a.address_type as AddressType))
        return "Address type must be billing, shipping, physical or legal.";
      if (!a.line1.trim()) return "Address line 1 is required.";
      if (a.line1.trim().length > 200)
        return "Address line 1 is too long (max 200).";
      if (a.line2.trim().length > 200)
        return "Address line 2 is too long (max 200).";
      if (!a.city.trim()) return "Address city is required.";
      if (a.city.trim().length > 100)
        return "Address city is too long (max 100).";
      if (!a.postal_code.trim()) return "Address postal code is required.";
      if (a.postal_code.trim().length > 16)
        return "Address postal code is too long (max 16).";
      if (a.country.trim().length > 64)
        return "Address country is too long (max 64).";
    }
    return null;
  }, [form, contacts, addresses, kind]);

  const submit = () => {
    if (clientError) {
      toast.error(clientError);
      return;
    }
    const baseContacts = contacts
      .filter((c) => c.name.trim())
      .map((c) => ({
        name: c.name.trim(),
        role: c.role.trim() || null,
        email: c.email.trim() || null,
        phone: c.phone.trim() || null,
        is_primary: c.is_primary,
      }));
    const baseAddresses = addresses
      .filter((a) => a.line1.trim() && a.city.trim() && a.postal_code.trim())
      .map((a) => ({
        address_type: a.address_type as AddressType,
        line1: a.line1.trim(),
        line2: a.line2.trim() || null,
        city: a.city.trim(),
        postal_code: a.postal_code.trim(),
        country: a.country.trim() || "IT",
        is_primary: a.is_primary,
      }));

    if (kind === "customer") {
      const payload: CustomerInput = {
        name: form.name.trim(),
        customer_type: form.customer_type as CustomerType,
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        vat_number: form.vat_number.trim() || null,
        credit_limit: num(form.credit_limit) ?? 0,
        balance: num(form.balance) ?? 0,
        tax_rate_default: num(form.tax_rate_default) ?? 22,
        notes: form.notes.trim() || null,
        is_active: form.is_active,
        contacts: baseContacts,
        addresses: baseAddresses,
      };
      if (form.code.trim()) payload.code = form.code.trim();

      if (editing && partnerId) {
        updateCustomer.mutate(
          { id: partnerId, ...payload },
          {
            onSuccess: () => {
              toast.success("Customer updated");
              onOpenChange(false);
              onSaved?.(partnerId);
            },
            onError: (error) =>
              toast.error(
                error instanceof Error ? error.message : "Update failed",
              ),
          },
        );
      } else {
        createCustomer.mutate(payload, {
          onSuccess: (result) => {
            toast.success("Customer created");
            onOpenChange(false);
            onSaved?.(result.id);
          },
          onError: (error) =>
            toast.error(error instanceof Error ? error.message : "Create failed"),
        });
      }
    } else {
      const payload: SupplierInput = {
        name: form.name.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        vat_number: form.vat_number.trim() || null,
        payment_terms: form.payment_terms.trim() || null,
        lead_time_days:
          form.lead_time_days.trim() === ""
            ? null
            : Number(form.lead_time_days),
        notes: form.notes.trim() || null,
        is_active: form.is_active,
        contacts: baseContacts,
        addresses: baseAddresses,
      };
      if (form.code.trim()) payload.code = form.code.trim();

      if (editing && partnerId) {
        updateSupplier.mutate(
          { id: partnerId, ...payload },
          {
            onSuccess: () => {
              toast.success("Supplier updated");
              onOpenChange(false);
              onSaved?.(partnerId);
            },
            onError: (error) =>
              toast.error(
                error instanceof Error ? error.message : "Update failed",
              ),
          },
        );
      } else {
        createSupplier.mutate(payload, {
          onSuccess: (result) => {
            toast.success("Supplier created");
            onOpenChange(false);
            onSaved?.(result.id);
          },
          onError: (error) =>
            toast.error(error instanceof Error ? error.message : "Create failed"),
        });
      }
    }
  };

  const busy =
    createCustomer.isPending ||
    updateCustomer.isPending ||
    createSupplier.isPending ||
    updateSupplier.isPending;
  const loadingDetail = editing && detailQuery.isPending;

  const title =
    (editing ? "Edit " : "New ") + (kind === "customer" ? "customer" : "supplier");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {kind === "customer"
              ? "Identity, credit and contact details. The code is auto-generated when left blank."
              : "Identity, commercial terms and contact details. The code is auto-generated when left blank."}
          </DialogDescription>
        </DialogHeader>

        {loadingDetail ? (
          <div className="space-y-3 py-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="partner-name">Name *</Label>
                <Input
                  id="partner-name"
                  name="name"
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder={
                    kind === "customer"
                      ? "e.g. Edilizia Rossi S.r.l."
                      : "e.g. Bosch Italia S.p.A."
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="partner-code">Code</Label>
                <Input
                  id="partner-code"
                  name="code"
                  value={form.code}
                  onChange={(e) => set("code", e.target.value)}
                  placeholder={
                    kind === "customer" ? "Auto (CUS-0000)" : "Auto (SUP-0000)"
                  }
                  className="font-mono"
                />
              </div>

              {kind === "customer" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="customer-type">Type</Label>
                  <Select
                    value={form.customer_type}
                    onValueChange={(value) => set("customer_type", value)}
                  >
                    <SelectTrigger id="customer-type" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="retail">Retail</SelectItem>
                      <SelectItem value="trade">Trade</SelectItem>
                      <SelectItem value="contractor">Contractor</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="supplier-payment-terms">Payment terms</Label>
                  <Input
                    id="supplier-payment-terms"
                    name="payment_terms"
                    value={form.payment_terms}
                    onChange={(e) => set("payment_terms", e.target.value)}
                    placeholder="e.g. Net 30"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="partner-email">Email</Label>
                <Input
                  id="partner-email"
                  name="email"
                  type="email"
                  value={form.email}
                  onChange={(e) => set("email", e.target.value)}
                  placeholder="name@company.com"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="partner-phone">Phone</Label>
                <Input
                  id="partner-phone"
                  name="phone"
                  value={form.phone}
                  onChange={(e) => set("phone", e.target.value)}
                  placeholder="+39 ..."
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="partner-vat">VAT number</Label>
                <Input
                  id="partner-vat"
                  name="vat_number"
                  value={form.vat_number}
                  onChange={(e) => set("vat_number", e.target.value)}
                  placeholder="e.g. IT01234567897"
                  className="font-mono"
                />
              </div>

              {kind === "customer" ? (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="customer-credit-limit">Credit limit</Label>
                    <Input
                      id="customer-credit-limit"
                      name="credit_limit"
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.credit_limit}
                      onChange={(e) => set("credit_limit", e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="customer-balance">Outstanding balance</Label>
                    <Input
                      id="customer-balance"
                      name="balance"
                      type="number"
                      step="0.01"
                      value={form.balance}
                      onChange={(e) => set("balance", e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="customer-tax-rate">Default VAT (%)</Label>
                    <Input
                      id="customer-tax-rate"
                      name="tax_rate_default"
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={form.tax_rate_default}
                      onChange={(e) => set("tax_rate_default", e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="supplier-lead-time">Lead time (days)</Label>
                  <Input
                    id="supplier-lead-time"
                    name="lead_time_days"
                    type="number"
                    min={0}
                    step={1}
                    value={form.lead_time_days}
                    onChange={(e) => set("lead_time_days", e.target.value)}
                    placeholder="e.g. 7"
                  />
                </div>
              )}

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="partner-notes">Notes</Label>
                <textarea
                  id="partner-notes"
                  name="notes"
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                  rows={3}
                  placeholder="Internal notes about this partner…"
                  className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                />
              </div>

              <div className="flex items-center gap-3 sm:col-span-2">
                <input
                  id="partner-is-active"
                  name="is_active"
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => set("is_active", e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                <Label htmlFor="partner-is-active" className="cursor-pointer">
                  Active
                </Label>
              </div>
            </div>

            {/* Contacts */}
            <div className="mt-6 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Contacts</h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setContacts((prev) => [
                      ...prev,
                      { name: "", role: "", email: "", phone: "", is_primary: false },
                    ])
                  }
                >
                  <Plus /> Add contact
                </Button>
              </div>
              {contacts.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  People at this partner you deal with (purchasing, site contact…).
                </p>
              )}
              {contacts.map((contact, index) => (
                <div key={index} className="space-y-2 rounded-md border p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor={`contact-name-${index}`} className="text-xs">
                        Name *
                      </Label>
                      <Input
                        id={`contact-name-${index}`}
                        name={`contact_name_${index}`}
                        value={contact.name}
                        onChange={(e) =>
                          setContacts((prev) =>
                            prev.map((row, i) =>
                              i === index ? { ...row, name: e.target.value } : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`contact-role-${index}`} className="text-xs">
                        Role
                      </Label>
                      <Input
                        id={`contact-role-${index}`}
                        name={`contact_role_${index}`}
                        value={contact.role}
                        onChange={(e) =>
                          setContacts((prev) =>
                            prev.map((row, i) =>
                              i === index ? { ...row, role: e.target.value } : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                        placeholder="e.g. Purchasing"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`contact-email-${index}`} className="text-xs">
                        Email
                      </Label>
                      <Input
                        id={`contact-email-${index}`}
                        name={`contact_email_${index}`}
                        type="email"
                        value={contact.email}
                        onChange={(e) =>
                          setContacts((prev) =>
                            prev.map((row, i) =>
                              i === index ? { ...row, email: e.target.value } : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`contact-phone-${index}`} className="text-xs">
                        Phone
                      </Label>
                      <Input
                        id={`contact-phone-${index}`}
                        name={`contact_phone_${index}`}
                        value={contact.phone}
                        onChange={(e) =>
                          setContacts((prev) =>
                            prev.map((row, i) =>
                              i === index ? { ...row, phone: e.target.value } : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => toggleContactPrimary(index)}
                      aria-pressed={contact.is_primary}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                        contact.is_primary
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-input text-muted-foreground hover:bg-muted",
                      )}
                    >
                      <Star
                        aria-hidden="true"
                        className={cn(
                          "h-3 w-3",
                          contact.is_primary && "fill-current",
                        )}
                      />
                      Primary contact
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() =>
                        setContacts((prev) => prev.filter((_, i) => i !== index))
                      }
                      aria-label="Remove contact"
                    >
                      <Trash2 /> Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            {/* Addresses */}
            <div className="mt-6 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Addresses</h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setAddresses((prev) => [
                      ...prev,
                      {
                        address_type: "billing",
                        line1: "",
                        line2: "",
                        city: "",
                        postal_code: "",
                        country: "IT",
                        is_primary: false,
                      },
                    ])
                  }
                >
                  <Plus /> Add address
                </Button>
              </div>
              {addresses.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Billing, shipping or legal addresses for this partner.
                </p>
              )}
              {addresses.map((address, index) => (
                <div key={index} className="space-y-2 rounded-md border p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor={`address-type-${index}`} className="text-xs">
                        Type
                      </Label>
                      <Select
                        value={address.address_type}
                        onValueChange={(value) =>
                          setAddresses((prev) =>
                            prev.map((row, i) =>
                              i === index
                                ? { ...row, address_type: value }
                                : row,
                            ),
                          )
                        }
                      >
                        <SelectTrigger
                          id={`address-type-${index}`}
                          className="h-8 text-sm"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="billing">Billing</SelectItem>
                          <SelectItem value="shipping">Shipping</SelectItem>
                          <SelectItem value="physical">Physical</SelectItem>
                          <SelectItem value="legal">Legal</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`address-country-${index}`} className="text-xs">
                        Country
                      </Label>
                      <Input
                        id={`address-country-${index}`}
                        name={`address_country_${index}`}
                        value={address.country}
                        onChange={(e) =>
                          setAddresses((prev) =>
                            prev.map((row, i) =>
                              i === index
                                ? { ...row, country: e.target.value }
                                : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor={`address-line1-${index}`} className="text-xs">
                        Line 1 *
                      </Label>
                      <Input
                        id={`address-line1-${index}`}
                        name={`address_line1_${index}`}
                        value={address.line1}
                        onChange={(e) =>
                          setAddresses((prev) =>
                            prev.map((row, i) =>
                              i === index
                                ? { ...row, line1: e.target.value }
                                : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                        placeholder="Street and number"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor={`address-line2-${index}`} className="text-xs">
                        Line 2
                      </Label>
                      <Input
                        id={`address-line2-${index}`}
                        name={`address_line2_${index}`}
                        value={address.line2}
                        onChange={(e) =>
                          setAddresses((prev) =>
                            prev.map((row, i) =>
                              i === index
                                ? { ...row, line2: e.target.value }
                                : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                        placeholder="Building, floor, unit…"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`address-city-${index}`} className="text-xs">
                        City *
                      </Label>
                      <Input
                        id={`address-city-${index}`}
                        name={`address_city_${index}`}
                        value={address.city}
                        onChange={(e) =>
                          setAddresses((prev) =>
                            prev.map((row, i) =>
                              i === index
                                ? { ...row, city: e.target.value }
                                : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={`address-postal-${index}`}
                        className="text-xs"
                      >
                        Postal code *
                      </Label>
                      <Input
                        id={`address-postal-${index}`}
                        name={`address_postal_${index}`}
                        value={address.postal_code}
                        onChange={(e) =>
                          setAddresses((prev) =>
                            prev.map((row, i) =>
                              i === index
                                ? { ...row, postal_code: e.target.value }
                                : row,
                            ),
                          )
                        }
                        className="h-8 text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => toggleAddressPrimary(index)}
                      aria-pressed={address.is_primary}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                        address.is_primary
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-input text-muted-foreground hover:bg-muted",
                      )}
                    >
                      <Star
                        aria-hidden="true"
                        className={cn(
                          "h-3 w-3",
                          address.is_primary && "fill-current",
                        )}
                      />
                      Primary address
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() =>
                        setAddresses((prev) =>
                          prev.filter((_, i) => i !== index),
                        )
                      }
                      aria-label="Remove address"
                    >
                      <Trash2 /> Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            {clientError && (
              <p className="mt-4 text-sm text-destructive" role="alert">
                {clientError}
              </p>
            )}
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || !!clientError || loadingDetail}>
            {busy ? "Saving…" : editing ? "Save changes" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}