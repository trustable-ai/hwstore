import { ImageOff } from "lucide-react";

import { cn } from "@/lib/utils";

interface ProductImageProps {
  src?: string;
  alt: string;
  className?: string;
  iconClassName?: string;
}

/** Product photo with a graceful placeholder for products without an image. */
export function ProductImage({ src, alt, className, iconClassName }: ProductImageProps) {
  if (!src) {
    return (
      <div className={cn("flex items-center justify-center bg-muted", className)}>
        <ImageOff className={cn("h-6 w-6 text-muted-foreground/40", iconClassName)} aria-hidden="true" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className={cn("bg-muted object-contain", className)}
    />
  );
}