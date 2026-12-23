/**
 * Sprite-sheet catalog for the 16 tool photos supplied with the app.
 *
 * Sources of truth are the static files served from public/:
 *   - /products.json           metadata: grid size, name, example price,
 *                              description per sprite cell (row/column)
 *   - /products/manifest.json  per-cell crop mapping (row/column -> png file)
 *
 * The picker renders each cell directly from the /products.png sprite via
 * CSS background-position, while the URL stored on a product stays the small
 * per-product crop so list and detail views only load what they display.
 */

import { useQuery } from "@tanstack/react-query";

export interface SpriteImage {
  /** Crop path stored as the product image_url, e.g. /products/0101-claw-hammer.png */
  url: string;
  name: string;
  row: number;
  column: number;
  price?: number;
  description?: string;
}

interface ProductsJson {
  image?: string;
  columns?: number;
  rows?: number;
  products?: {
    row: number;
    column: number;
    name: string;
    price?: number;
    description?: string;
  }[];
}

interface ManifestJson {
  cells?: { row: number; column: number; file: string; name?: string }[];
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load ${url}: ${response.status}`);
  }
  return (await response.json()) as T;
}

/** Load the sprite metadata and join it with the per-cell crop manifest. */
export function useSpriteImages() {
  return useQuery({
    queryKey: ["sprite-images"],
    queryFn: async (): Promise<SpriteImage[]> => {
      const [meta, manifest] = await Promise.all([
        fetchJson<ProductsJson>("/products.json"),
        fetchJson<ManifestJson>("/products/manifest.json"),
      ]);
      const files = new Map(
        (manifest.cells ?? []).map((cell) => [
          `${cell.row}:${cell.column}`,
          cell.file,
        ]),
      );
      return (meta.products ?? [])
        .map((product) => {
          const file = files.get(`${product.row}:${product.column}`);
          if (!file) return null;
          return {
            url: `/${file.replace(/^\/+/, "")}`,
            name: product.name,
            row: product.row,
            column: product.column,
            price: product.price,
            description: product.description,
          };
        })
        .filter((entry): entry is SpriteImage => entry !== null);
    },
    // Static public assets: never refetch within the session.
    staleTime: Infinity,
  });
}

/**
 * CSS background properties that show one cell of the sprite sheet.
 * Works for any rows x columns grid (the supplied sheet is 4x4).
 */
export function spriteCellStyle(
  row: number,
  column: number,
  rows = 4,
  columns = 4,
): React.CSSProperties {
  const x = columns > 1 ? ((column - 1) / (columns - 1)) * 100 : 0;
  const y = rows > 1 ? ((row - 1) / (rows - 1)) * 100 : 0;
  return {
    backgroundImage: "url(/products.png)",
    backgroundSize: `${columns * 100}% ${rows * 100}%`,
    backgroundPosition: `${x}% ${y}%`,
  };
}