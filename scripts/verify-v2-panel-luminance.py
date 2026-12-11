#!/usr/bin/env python3
"""
Automated V2 Daytime Panel Luminance & Dark-Slab Guard.

Enforces Rule 1 of `docs/v2-art-bible.md` (60-30-10 sunny daytime palette):
measures opaque pixels inside the target crop of a UI panel or screenshot and
fails loudly (exit code 1) when a daytime surface regresses into dark slate-navy
or muddy black slabs (e.g. legacy `#212F41`, L=0.179).

Usage:
  python3 scripts/verify-v2-panel-luminance.py <image.png> [--crop x0,y0,x1,y1] [--min-luma 0.58] [--max-dark-ratio 0.35]
  Crop values are normalized fractions in [0, 1]. Defaults to center 0.20,0.20,0.80,0.80.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def parse_crop(raw: str) -> tuple[float, float, float, float]:
    parts = [float(p.strip()) for p in raw.split(",")]
    if len(parts) != 4:
        raise ValueError("--crop must have 4 comma-separated fractions: x0,y0,x1,y1")
    x0, y0, x1, y1 = parts
    if not (0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0):
        raise ValueError("--crop bounds must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1")
    return x0, y0, x1, y1


def measure_image(
    img_path: Path,
    crop: tuple[float, float, float, float],
) -> tuple[float, float, float, str]:
    im = Image.open(img_path).convert("RGBA")
    arr = np.asarray(im, dtype=np.float32)
    h, w, _ = arr.shape
    x0, y0, x1, y1 = crop
    region = arr[int(h * y0) : int(h * y1), int(w * x0) : int(w * x1)]
    opaque = region[region[..., 3] > 200]
    if opaque.size == 0:
        raise ValueError(f"No opaque pixels inside crop {crop} of {img_path}")
    rgb = opaque[..., :3]
    # ITU-R BT.709 perceptual luminance in [0, 1]
    luma = (0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]) / 255.0
    mean_luma = float(luma.mean())
    dark_ratio = float((luma < 0.28).mean())
    bright_ratio = float((luma >= 0.72).mean())
    mean_rgb = rgb.mean(axis=0)
    mean_hex = "#{:02X}{:02X}{:02X}".format(int(mean_rgb[0]), int(mean_rgb[1]), int(mean_rgb[2]))
    return mean_luma, dark_ratio, bright_ratio, mean_hex


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify V2 daytime UI brightness discipline.")
    parser.add_argument("images", nargs="+", type=Path, help="PNG/JPG paths to inspect.")
    parser.add_argument("--crop", default="0.20,0.20,0.80,0.80", help="Normalized x0,y0,x1,y1.")
    parser.add_argument("--min-luma", type=float, default=0.58, help="Minimum mean BT.709 luma.")
    parser.add_argument(
        "--max-dark-ratio",
        type=float,
        default=0.35,
        help="Maximum fraction of dark pixels (luma < 0.28).",
    )
    args = parser.parse_args()
    crop = parse_crop(args.crop)

    failed = False
    for img_path in args.images:
        if not img_path.exists():
            print(f"FAIL  {img_path} — file not found", file=sys.stderr)
            failed = True
            continue
        mean_luma, dark_ratio, bright_ratio, mean_hex = measure_image(img_path, crop)
        ok = mean_luma >= args.min_luma and dark_ratio <= args.max_dark_ratio
        tag = "PASS" if ok else "FAIL"
        print(
            f"{tag}  {img_path.name}: mean={mean_hex} luma={mean_luma:.3f} (min {args.min_luma:.2f}) "
            f"dark={dark_ratio * 100:.1f}% (max {args.max_dark_ratio * 100:.0f}%) "
            f"bright={bright_ratio * 100:.1f}%"
        )
        if not ok:
            failed = True

    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
