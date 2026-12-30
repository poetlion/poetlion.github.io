#!/usr/bin/env python3
"""Generate PNG icons from icons/icon.svg (pixel-rect SVG) using only stdlib.

The GitHub connector snapshot push only accepts UTF-8 text, so PNG binaries
cannot be pushed directly. The Pages workflow (.github/workflows/static.yml)
runs this script before uploading the artifact, producing the PNGs that
index.html / manifest.webmanifest reference. Run locally the same way:

    python3 generate_icons.py            # writes into ./icons next to this file
"""
import os
import re
import struct
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
SVG = os.path.join(HERE, "icons", "icon.svg")
BG = (0x0B, 0x12, 0x20)


def parse_rects(svg_text):
    vb = re.search(r'viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"', svg_text)
    minx, miny, w, h = (float(vb.group(i)) for i in range(1, 5))
    rects = []
    for m in re.finditer(r'<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="#([0-9a-fA-F]{6})"/>', svg_text):
        x, y, rw, rh = (float(m.group(i)) for i in range(1, 5))
        fill = m.group(5)
        rgb = tuple(int(fill[i:i + 2], 16) for i in (0, 2, 4))
        rects.append((x - minx, y - miny, rw, rh, rgb))
    return w, h, rects


def render(size, pad_ratio, vw, vh, rects):
    """Render square RGB image (list of bytearray rows) with the sprite centred."""
    rows = [bytearray(bytes(BG) * size) for _ in range(size)]
    avail = size * (1 - 2 * pad_ratio)
    scale = min(avail / vw, avail / vh)
    ox = (size - vw * scale) / 2
    oy = (size - vh * scale) / 2
    for (x, y, rw, rh, rgb) in rects:
        x0 = max(0, int(round(ox + x * scale)))
        x1 = min(size, int(round(ox + (x + rw) * scale)))
        y0 = max(0, int(round(oy + y * scale)))
        y1 = min(size, int(round(oy + (y + rh) * scale)))
        seg = bytes(rgb) * max(0, x1 - x0)
        for yy in range(y0, y1):
            rows[yy][x0 * 3:x1 * 3] = seg
    return rows


def write_png(path, size, rows):
    raw = b"".join(b"\x00" + bytes(r) for r in rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)
    return len(png)


def main():
    with open(SVG, encoding="utf-8") as f:
        vw, vh, rects = parse_rects(f.read())
    if not rects:
        print("no rects parsed from", SVG, file=sys.stderr)
        return 1
    targets = [
        ("apple-touch-icon.png", 180, 0.04),
        ("icon-192.png", 192, 0.04),
        ("icon-512.png", 512, 0.04),
        ("icon-maskable-512.png", 512, 0.14),
    ]
    for name, size, pad in targets:
        rows = render(size, pad, vw, vh, rects)
        n = write_png(os.path.join(HERE, "icons", name), size, rows)
        print(name, size, n, "bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
