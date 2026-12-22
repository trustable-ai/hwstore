import { useState } from "react";
import { Mail, Plus, Store, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { users } from "@/data/operations";
import type { User, UserRole } from "@/data/types";
import { formatDateTime } from "@/lib/format";

const roleLabel: Record<UserRole, string> = {
  admin: "Administrator",
  manager: "Manager",
  cashier: "Cashier",
  "stock-keeper": "Stock keeper",
};

const roleVariant: Record<UserRole, "default" | "info" | "secondary" | "warning"> = {
  admin: "default",
  manager: "info",
  cashier: "secondary",
  "stock-keeper": "warning",
};

export default function Settings() {
  const [storeName, setStoreName] = useState("BuildPro Hardware S.r.l.");
  const [vatNumber, setVatNumber] = useState("IT08123456789");
  const [address, setAddress] = useState("Viale dell'Artigianato 12, Brescia");
  const [currency, setCurrency] = useState("EUR");
  const [taxRate, setTaxRate] = useState("22");

  const columns: Column<User>[] = [
    {
      key: "name",
      header: "User",
      sortable: true,
      sortValue: (u) => u.name,
      render: (u) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
            {u.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">{u.name}</p>
            <p className="truncate text-xs text-muted-foreground">{u.email}</p>
          </div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Role",
      sortable: true,
      sortValue: (u) => u.role,
      render: (u) => (
        <Badge variant={roleVariant[u.role]} className="capitalize">
          {roleLabel[u.role]}
        </Badge>
      ),
    },
    { key: "status", header: "Status", render: (u) => <StatusBadge status={u.status} /> },
    {
      key: "lastLogin",
      header: "Last login",
      sortable: true,
      sortValue: (u) => u.lastLogin,
      render: (u) => <span className="text-sm text-muted-foreground">{u.lastLogin}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users & Settings"
        description="Manage staff accounts, roles and store configuration"
        actions={
          <Button>
            <UserPlus /> Invite user
          </Button>
        }
      />

      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="store">Store settings</TabsTrigger>
          <TabsTrigger value="roles">Roles & permissions</TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="mt-4">
          <DataTable
            columns={columns}
            rows={users}
            rowKey={(u) => u.id}
            searchPlaceholder="Search users…"
            searchValue={(u) => `${u.name} ${u.email} ${u.role}`}
            pageSize={10}
          />
        </TabsContent>

        <TabsContent value="store" className="mt-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Store className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Store identity
                </CardTitle>
                <CardDescription>Shown on receipts, quotes and reports</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="store-name">Store name</Label>
                  <Input id="store-name" name="store-name" value={storeName} onChange={(e) => setStoreName(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="store-vat">VAT number</Label>
                  <Input id="store-vat" name="store-vat" value={vatNumber} onChange={(e) => setVatNumber(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="store-address">Address</Label>
                  <Input id="store-address" name="store-address" value={address} onChange={(e) => setAddress(e.target.value)} />
                </div>
                <Button onClick={() => toast.success("Store settings saved")}>Save changes</Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Sales & tax
                </CardTitle>
                <CardDescription>Defaults applied to new sales and quotes</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="store-currency">Currency</Label>
                  <Input id="store-currency" name="store-currency" value={currency} onChange={(e) => setCurrency(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="store-tax">Default VAT rate (%)</Label>
                  <Input
                    id="store-tax"
                    name="store-tax"
                    type="number"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                  />
                </div>
                <Separator />
                <div className="space-y-1.5">
                  <Label htmlFor="receipt-footer">Receipt footer</Label>
                  <Input id="receipt-footer" name="receipt-footer" defaultValue="Grazie! Returns within 30 days with receipt." />
                </div>
                <Button onClick={() => toast.success("Sales settings saved")}>Save changes</Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="roles" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Role permissions</CardTitle>
              <CardDescription>What each staff role can do in TrueERP</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {(
                [
                  ["Administrator", "Full access: settings, users, refunds, stock adjustments, all reports."],
                  ["Manager", "Approve returns and quotes, view all reports, manage catalog and purchasing."],
                  ["Cashier", "POS sales, held sales, customer lookup, quotes. No refunds or stock edits."],
                  ["Stock keeper", "Goods receiving, stock movements, purchase orders, barcode printing."],
                ] as const
              ).map(([role, desc]) => (
                <div key={role} className="flex gap-3">
                  <Badge variant="secondary" className="h-fit shrink-0">
                    {role}
                  </Badge>
                  <p className="text-muted-foreground">{desc}</p>
                </div>
              ))}
              <Button variant="outline" className="mt-2">
                <Plus /> Define custom role
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}