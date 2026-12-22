#!/usr/bin/env python3
"""Analyze public/products.png (4x4 tool grid), detect cell boundaries,
extract each tool as a separate PNG, and emit a manifest with per-cell
color statistics. Pure standard library (zlib/struct) - no PIL needed.

One-off asset tool; safe to delete after use.
"""
import json
import os
import struct
import zlib
from collections import Counter

ROOT = "/tmp/workbench/truerp"
SRC = os.path.join(ROOT, "public/products.png")
OUT_DIR = os.path.join(ROOT, "public/products")
MANIFEST = os.path.join(OUT_DIR, "manifest.json")


def read_png(path):
    with open(path, "rb") as f:
        data = f.read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    pos = 8
    idat = bytearray()
    ihdr = None
    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        if ctype == b"IHDR":
            ihdr = struct.unpack(">IIBBBBB", chunk)
        elif ctype == b"IDAT":
            idat += chunk
        elif ctype == b"IEND":
            break
        pos += 12 + length
    w, h, depth, color, comp, filt, inter = ihdr
    assert (depth, color, inter) == (8, 2, 0), f"unsupported PNG: {ihdr}"
    raw = zlib.decompress(bytes(idat))
    stride = w * 3
    out = bytearray(h * stride)
    prev = bytearray(stride)

    def paeth(a, b, c):
        p = a + b - c
        pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
        if pa <= pb and pa <= pc:
            return a
        if pb <= pc:
            return b
        return c

    pos = 0
    for y in range(h):
        f = raw[pos]
        pos += 1
        line = bytearray(raw[pos : pos + stride])
        pos += stride
        if f == 1:
            for i in range(3, stride):
                line[i] = (line[i] + line[i - 3]) & 255
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif f == 3:
            for i in range(stride):
                a = line[i - 3] if i >= 3 else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif f == 4:
            for i in range(stride):
                a = line[i - 3] if i >= 3 else 0
                c = prev[i - 3] if i >= 3 else 0
                line[i] = (line[i] + paeth(a, prev[i], c)) & 255
        out[y * stride : (y + 1) * stride] = line
        prev = line
    return w, h, out


def write_png(path, w, h, pixels):
    """pixels: bytearray of w*h*3 RGB rows."""
    raw = bytearray()
    stride = w * 3
    for y in range(h):
        raw.append(0)  # filter none
        raw += pixels[y * stride : (y + 1) * stride]

    def chunk(ctype, payload):
        c = struct.pack(">I", len(payload)) + ctype + payload
        c += struct.pack(">I", zlib.crc32(ctype + payload) & 0xFFFFFFFF)
        return c

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 6))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def is_bg(px, bg, tol=12):
    return (
        abs(px[0] - bg[0]) <= tol
        and abs(px[1] - bg[1]) <= tol
        and abs(px[2] - bg[2]) <= tol
    )


def main():
    w, h, px = read_png(SRC)
    print(f"decoded {w}x{h}")
    stride = w * 3

    # Background color: most common color along the top edge.
    edge = Counter()
    for x in range(0, w, 3):
        i = x * 3
        edge[(px[i], px[i + 1], px[i + 2])] += 1
    bg = edge.most_common(1)[0][0]
    print("background:", bg)

    def row_bg_frac(y):
        cnt = 0
        base = y * stride
        for x in range(0, w, 2):
            i = base + x * 3
            if is_bg(px[i : i + 3], bg):
                cnt += 1
        return cnt / (w // 2)

    def col_bg_frac(x):
        cnt = 0
        for y in range(0, h, 2):
            i = y * stride + x * 3
            if is_bg(px[i : i + 3], bg):
                cnt += 1
        return cnt / (h // 2)

    row_frac = [row_bg_frac(y) for y in range(h)]
    col_frac = [col_bg_frac(x) for x in range(w)]

    BG_T = 0.97

    def bands(fracs):
        """Return list of (start, end) content bands separated by bg runs."""
        res = []
        start = None
        for i, f in enumerate(fracs):
            if f < BG_T and start is None:
                start = i
            elif f >= BG_T and start is not None:
                res.append((start, i))
                start = None
        if start is not None:
            res.append((start, len(fracs)))
        return res

    row_bands = bands(row_frac)
    col_bands = bands(col_frac)
    print("row bands:", row_bands)
    print("col bands:", col_bands)

    if len(row_bands) != 4 or len(col_bands) != 4:
        # Merge bands separated by tiny gaps (< 8px) and drop slivers (< 20px).
        def merge(bs, min_gap=8, min_size=20):
            merged = []
            for b in bs:
                if merged and b[0] - merged[-1][1] < min_gap:
                    merged[-1] = (merged[-1][0], b[1])
                else:
                    merged.append(list(b))
            return [tuple(b) for b in merged if b[1] - b[0] >= min_size]

        row_bands = merge(row_bands)
        col_bands = merge(col_bands)
        print("merged rows:", row_bands)
        print("merged cols:", col_bands)

    if len(row_bands) != 4 or len(col_bands) != 4:
        # Fallback: equal quarters.
        q = [round(i * w / 4) for i in range(5)]
        row_bands = [(q[i], q[i + 1]) for i in range(4)]
        col_bands = [(q[i], q[i + 1]) for i in range(4)]
        print("FALLBACK equal quarters")

    meta = json.load(open(os.path.join(ROOT, "public/products.json")))
    by_cell = {(p["row"], p["column"]): p for p in meta["products"]}

    os.makedirs(OUT_DIR, exist_ok=True)
    cells = []
    for r, (y0, y1) in enumerate(row_bands, start=1):
        for c, (x0, x1) in enumerate(col_bands, start=1):
            info = by_cell.get((r, c), {})
            name = info.get("name", f"tool-r{r}c{c}")
            slug = name.lower().replace(" ", "-")
            fname = f"{r:02d}{c:02d}-{slug}.png"
            cw, ch = x1 - x0, y1 - y0
            crop = bytearray(cw * ch * 3)
            # Cell-local background: average of the four corner patches.
            corners = []
            for cy0, cy1 in ((0, 6), (ch - 6, ch)):
                for cx0, cx1 in ((0, 6), (cw - 6, cw)):
                    vals = []
                    for yy in range(cy0, cy1):
                        for xx in range(cx0, cx1):
                            i = (y0 + yy) * stride + (x0 + xx) * 3
                            vals.append((px[i], px[i + 1], px[i + 2]))
                    corners.append(tuple(sum(v[k] for v in vals) // len(vals) for k in range(3)))
            cell_bg = tuple(sum(c[k] for c in corners) // len(corners) for k in range(3))
            # stats
            nonbg = 0
            total = 0
            colorc = Counter()
            rs = gs = bs_ = 0
            minx, miny, maxx, maxy = cw, ch, -1, -1
            for y in range(y0, y1):
                base = y * stride
                for x in range(x0, x1):
                    i = base + x * 3
                    p = (px[i], px[i + 1], px[i + 2])
                    cy = (y - y0) * cw
                    crop[cy * 3 : cy * 3 + 3] = px[i : i + 3]
                    total += 1
                    if not is_bg(p, cell_bg, tol=18):
                        nonbg += 1
                        rs += p[0]
                        gs += p[1]
                        bs_ += p[2]
                        colorc[(p[0] // 32 * 32, p[1] // 32 * 32, p[2] // 32 * 32)] += 1
                        lx, ly = x - x0, y - y0
                        if lx < minx: minx = lx
                        if lx > maxx: maxx = lx
                        if ly < miny: miny = ly
                        if ly > maxy: maxy = ly
            write_png(os.path.join(OUT_DIR, fname), cw, ch, crop)
            dom = [
                {"rgb": list(k), "pixels": v}
                for k, v in colorc.most_common(3)
            ]
            bbox = None
            if maxx >= 0:
                bbox = [minx, miny, maxx + 1, maxy + 1]
            cells.append(
                {
                    "row": r,
                    "column": c,
                    "file": f"products/{fname}",
                    "name": name,
                    "width": cw,
                    "height": ch,
                    "cellBackground": list(cell_bg),
                    "contentCoverage": round(nonbg / total, 4),
                    "contentBBox": bbox,
                    "avgColor": [rs // max(nonbg, 1), gs // max(nonbg, 1), bs_ // max(nonbg, 1)],
                    "dominantColors": dom,
                }
            )
            print(
                f"cell r{r}c{c} {name!r}: {cw}x{ch} cellbg={cell_bg} "
                f"coverage={nonbg/total:.3f} bbox={bbox} "
                f"avg=({rs//max(nonbg,1)},{gs//max(nonbg,1)},{bs_//max(nonbg,1)})"
            )

    manifest = {
        "sourceImage": "products/products.png",
        "sourceSize": [w, h],
        "grid": {"rows": 4, "columns": 4},
        "background": list(bg),
        "note": (
            "Crops extracted from the original image; original preserved untouched. "
            "Identification per supplied products.json metadata."
        ),
        "cells": cells,
    }
    with open(MANIFEST, "w") as f:
        json.dump(manifest, f, indent=2)
    print("manifest written:", MANIFEST)


if __name__ == "__main__":
    main()