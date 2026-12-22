/**
 * Categories — product category browser backed by /api/my/v1/categories.
 *
 * Reads the configurable category tree from PostgreSQL (never hardcoded)
 * and links each category into the filtered product list.
 */

import { FolderOpen, Tags } from "lucide-react";
import { Link } from "react-router-dom";

import { PageHeader } from "@/components/shared/PageHeader";
import { useCategories } from "@/hooks/useCatalog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNumber } from "@/lib/format";

export default function Categories() {
  const categoriesQuery = useCategories();
  const categories = categoriesQuery.data?.items ?? [];
  const totalProducts = categories.reduce(
    (sum, c) => sum + (c.product_count ?? 0),
    0,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Product Categories"
        description={
          categoriesQuery.isPending
            ? "Loading categories…"
            : `${formatNumber(categories.length)} categories organising ${formatNumber(totalProducts)} products`
        }
      />

      {categoriesQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="font-medium text-destructive">Failed to load categories</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {categoriesQuery.error instanceof Error
              ? categoriesQuery.error.message
              : "Unexpected error."}
          </p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => categoriesQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : categoriesQuery.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-48 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {categories.map((cat) => (
            <Card
              key={cat.id}
              className="group transition-shadow hover:shadow-md"
            >
              <CardContent className="p-5">
                <div className="flex items-start justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Tags className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    {cat.slug}
                  </span>
                </div>
                <h2 className="mt-3 font-semibold group-hover:text-primary">
                  {cat.name}
                </h2>
                <p className="mt-1 line-clamp-2 min-h-[2.5rem] text-sm text-muted-foreground">
                  {cat.description ?? "No description."}
                </p>
                <dl className="mt-4 grid grid-cols-2 gap-2 border-t pt-3 text-center">
                  <div>
                    <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Products
                    </dt>
                    <dd className="text-sm font-bold">
                      {formatNumber(cat.product_count ?? 0)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Order
                    </dt>
                    <dd className="text-sm font-bold">
                      {cat.sort_order ?? "—"}
                    </dd>
                  </div>
                </dl>
                <Button asChild variant="outline" size="sm" className="mt-4 w-full">
                  <Link to={`/products?category=${cat.slug}`}>
                    <FolderOpen /> Browse products
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
          {categories.length === 0 && (
            <p className="col-span-full py-16 text-center text-muted-foreground">
              No categories configured yet.
            </p>
          )}
        </div>
      )}
    </div>
  );
}