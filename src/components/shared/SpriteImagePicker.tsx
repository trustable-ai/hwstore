/**
 * SpriteImagePicker — pick one of the 16 supplied tool photos.
 *
 * Renders the cells of the /products.png sprite sheet (metadata from
 * /products.json joined with /products/manifest.json) as a clickable grid.
 * Each tile shows its cell straight from the sprite via CSS background
 * position; selecting a tile reports the small per-product crop URL that is
 * stored as the product image. Selecting the active tile clears it.
 */

import { Check, ImageOff } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { spriteCellStyle, useSpriteImages } from "@/lib/productImages";
import { cn } from "@/lib/utils";

interface SpriteImagePickerProps {
  /** Current image_url value; "" means no photo selected. */
  value: string;
  onChange: (url: string) => void;
}

export function SpriteImagePicker({ value, onChange }: SpriteImagePickerProps) {
  const query = useSpriteImages();

  if (query.isPending) {
    return (
      <div
        className="grid grid-cols-4 gap-2 sm:grid-cols-8"
        aria-hidden="true"
      >
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} className="aspect-square w-full rounded-md" />
        ))}
      </div>
    );
  }

  if (query.isError || (query.data?.length ?? 0) === 0) {
    return (
      <p className="flex items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
        <ImageOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        Product photo sheet unavailable — you can still paste an image URL
        below.
      </p>
    );
  }

  return (
    <div
      className="grid grid-cols-4 gap-2 sm:grid-cols-8"
      role="group"
      aria-label="Product photo sheet"
    >
      {query.data.map((image) => {
        const selected = value === image.url;
        const label =
          image.price != null
            ? `${image.name} — €${image.price.toFixed(2)}`
            : image.name;
        return (
          <button
            key={image.url}
            type="button"
            aria-pressed={selected}
            aria-label={label}
            title={label}
            onClick={() => onChange(selected ? "" : image.url)}
            className={cn(
              "relative aspect-square overflow-hidden rounded-md border bg-muted transition-all",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "border-primary ring-2 ring-ring"
                : "border-transparent hover:border-primary/60 hover:shadow-sm",
            )}
          >
            <span
              className="absolute inset-0"
              style={spriteCellStyle(image.row, image.column)}
              aria-hidden="true"
            />
            {selected && (
              <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
                <Check className="h-3 w-3" aria-hidden="true" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}